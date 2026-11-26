use super::{FileTimings, SessionTiming};
use crate::error::AppError;
use crate::session_manager::providers::agy;
use rusqlite::{Connection, OpenFlags, OptionalExtension};
use std::path::Path;

enum Field<'a> {
    Integer(u64),
    Bytes(&'a [u8]),
    Fixed,
}

fn varint(data: &mut &[u8]) -> Option<u64> {
    let mut value = 0;
    for shift in (0..64).step_by(7) {
        let (&byte, tail) = data.split_first()?;
        *data = tail;
        if shift == 63 && byte > 1 {
            return None;
        }
        value |= u64::from(byte & 127) << shift;
        if byte < 128 {
            return Some(value);
        }
    }
    None
}

// An absent proto3 scalar defaults to zero. A malformed field must not select generation zero.
fn field(mut data: &[u8], number: u64) -> Option<Option<Field<'_>>> {
    while !data.is_empty() {
        let key = varint(&mut data)?;
        let value = match key & 7 {
            0 => Field::Integer(varint(&mut data)?),
            2 => {
                let len = usize::try_from(varint(&mut data)?).ok()?;
                let (bytes, tail) = data.split_at_checked(len)?;
                data = tail;
                Field::Bytes(bytes)
            }
            1 | 5 => {
                data = data.get(if key & 7 == 1 { 8.. } else { 4.. })?;
                Field::Fixed
            }
            _ => return None,
        };
        if key >> 3 == number {
            return Some(Some(value));
        }
    }
    Some(None)
}

fn message(data: &[u8], number: u64) -> Option<&[u8]> {
    match field(data, number)?? {
        Field::Bytes(bytes) => Some(bytes),
        _ => None,
    }
}

fn integer(data: &[u8], number: u64) -> Option<u64> {
    match field(data, number)? {
        Some(Field::Integer(n)) => Some(n),
        None => Some(0),
        _ => None,
    }
}

fn duration_ms(data: &[u8], number: u64) -> Option<u64> {
    let duration = message(data, number)?;
    let nanos = integer(duration, 2)?;
    if nanos >= 1_000_000_000 {
        return None;
    }
    integer(duration, 1)?
        .checked_mul(1000)?
        .checked_add(nanos / 1_000_000)
}

fn sqlite_file_uri(url: &url::Url) -> String {
    // SQLite's bundled VFS accepts UNC hosts in the filename (//host/share),
    // but rejects them in the URI authority (file://host/share).
    if url.has_host() {
        format!("file:////{}", &url[url::Position::BeforeHost..])
    } else {
        url.as_str().to_owned()
    }
}

pub(super) fn read(transcript: &Path, native: &Path) -> Result<FileTimings, AppError> {
    let mut result = FileTimings::default();
    if !native.is_file() {
        return Ok(result);
    }
    // Closed WAL databases may have no sidecars in a read-only session directory.
    // A live WAL must participate in the same snapshot as its main database.
    let mut uri = url::Url::from_file_path(native).map_err(|_| {
        AppError::Config(format!("Invalid AGY database path: {}", native.display()))
    })?;
    if !native.with_extension("db-wal").exists() {
        uri.query_pairs_mut().append_pair("immutable", "1");
    }
    let mut conn = Connection::open_with_flags(
        sqlite_file_uri(&uri),
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI,
    )?;
    let tx = conn.transaction()?;
    let mut generations = tx.prepare("SELECT data FROM gen_metadata WHERE idx = ?1")?;
    let mut query = tx.prepare("SELECT idx, metadata FROM steps WHERE step_type = 15")?;
    let mut rows = query.query([])?;
    let steps = agy::read_steps(&agy::data_dir(), transcript)?;
    let session = native.file_stem().unwrap_or_default().to_string_lossy();
    while let Some(row) = rows.next()? {
        let idx: u64 = row.get(0)?;
        let Some(step) = steps
            .get(&idx)
            .filter(|s| s.kind == "PLANNER_RESPONSE" && s.status.as_deref() == Some("DONE"))
        else {
            continue;
        };
        let metadata: Vec<u8> = row.get(1)?;
        let Some(generation) = message(&metadata, 20).and_then(|m| integer(m, 3)) else {
            continue;
        };
        let Some(bytes): Option<Vec<u8>> = generations
            .query_row([generation], |row| row.get(0))
            .optional()?
        else {
            continue;
        };
        let Some(response) = message(&bytes, 1) else {
            continue;
        };
        let Some(output) = step.output_tokens.map(u64::from) else {
            continue;
        };
        if message(response, 4).and_then(|u| integer(u, 3)) != Some(output) {
            continue;
        }
        let first = duration_ms(response, 11);
        let stream = duration_ms(response, 12);
        if first.is_none() && stream.is_none() {
            continue;
        }
        result.request(
            step.model.clone().unwrap_or_else(|| "unknown".into()),
            format!("agy:{session}:{idx}"),
            SessionTiming {
                elapsed_ms: first.zip(stream).and_then(|(a, b)| a.checked_add(b)),
                first_token_ms: first,
                generation_ms: stream,
                output_tokens: output,
            },
        );
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sqlite_accepts_a_wsl_unc_path_with_immutable_and_escaped_characters() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("session #1.db");
        Connection::open(&file)
            .unwrap()
            .execute("CREATE TABLE timing(ms INTEGER)", [])
            .unwrap();
        let unc = url::Url::parse("file://wsl.localhost/Ubuntu/home/session%20%231.db?immutable=1")
            .unwrap();
        assert_eq!(
            sqlite_file_uri(&unc),
            "file:////wsl.localhost/Ubuntu/home/session%20%231.db?immutable=1"
        );
        // The same URI parser is used by both the Unix and Windows VFS.
        #[cfg(unix)]
        {
            let local = url::Url::from_file_path(&file).unwrap();
            let mut parts = local.path()[1..].splitn(2, '/');
            let host = parts.next().unwrap();
            let path = parts.next().unwrap();
            let url = url::Url::parse(&format!("file://{host}/{path}?immutable=1")).unwrap();
            let db = Connection::open_with_flags(
                sqlite_file_uri(&url),
                OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI,
            )
            .unwrap();
            assert_eq!(
                db.query_row("SELECT count(*) FROM timing", [], |r| r.get::<_, u32>(0))
                    .unwrap(),
                0
            );
        }
    }
}
