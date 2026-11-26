use super::utils::{parse_timestamp_to_ms, truncate_summary, TITLE_MAX_CHARS};
use crate::error::AppError;
use crate::session_manager::{SessionMessage, SessionMeta};
use rusqlite::{Connection, OpenFlags};
use serde::Deserialize;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::{BufRead, BufReader, ErrorKind};
use std::path::{Path, PathBuf};

const TRANSCRIPT: &str = ".system_generated/logs/transcript_full.jsonl";

pub(crate) fn data_dir() -> PathBuf {
    crate::settings::get_settings()
        .agy_data_dir
        .as_deref()
        .map(crate::settings::resolve_override_path)
        .unwrap_or_else(|| crate::config::get_home_dir().join(".gemini/antigravity-cli"))
}

#[derive(Deserialize)]
pub(crate) struct Step {
    step_index: u64,
    #[serde(rename = "type")]
    pub kind: String,
    pub status: Option<String>,
    content: Option<String>,
    #[serde(default)]
    created_at: serde_json::Value,
    pub model: Option<String>,
    pub input_tokens: Option<u32>,
    pub output_tokens: Option<u32>,
    pub cache_read_tokens: Option<u32>,
    pub cache_write_tokens: Option<u32>,
}

impl Step {
    pub fn timestamp(&self) -> Option<i64> {
        parse_timestamp_to_ms(&self.created_at)
    }

    fn message(&self) -> Option<(&'static str, &str)> {
        let text = self.content.as_deref()?;
        let (role, text) = match self.kind.as_str() {
            "USER_INPUT" => {
                let prompt = text
                    .split_once("<USER_REQUEST>")
                    .and_then(|(_, rest)| rest.split_once("</USER_REQUEST>"))
                    .map_or(text, |(prompt, _)| prompt);
                ("user", prompt)
            }
            "PLANNER_RESPONSE" => ("assistant", text),
            _ => return None,
        };
        let text = text.trim();
        (!text.is_empty()).then_some((role, text))
    }
}

pub(crate) fn transcripts(root: &Path) -> Result<Vec<(String, PathBuf)>, AppError> {
    let brain = root.join("brain");
    let entries = match fs::read_dir(&brain) {
        Ok(entries) => entries,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(AppError::io(&brain, e)),
    };
    let mut files = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|e| AppError::io(&brain, e))?;
        if !entry
            .file_type()
            .map_err(|e| AppError::io(entry.path(), e))?
            .is_dir()
        {
            continue;
        }
        let path = entry.path().join(TRANSCRIPT);
        if path.is_file() {
            files.push((entry.file_name().to_string_lossy().into_owned(), path));
        }
    }
    Ok(files)
}

pub(crate) fn read_steps(root: &Path, path: &Path) -> Result<BTreeMap<u64, Step>, AppError> {
    let brain = root.join("brain");
    let brain = brain.canonicalize().map_err(|e| AppError::io(&brain, e))?;
    let path = path.canonicalize().map_err(|e| AppError::io(path, e))?;
    if !path.strip_prefix(&brain).is_ok_and(|relative| {
        relative
            .components()
            .skip(1)
            .eq(Path::new(TRANSCRIPT).components())
    }) {
        return Err(AppError::InvalidInput(format!(
            "Invalid Antigravity transcript: {}",
            path.display()
        )));
    }
    let file = fs::File::open(&path).map_err(|e| AppError::io(&path, e))?;
    let mut steps = BTreeMap::new();
    for line in BufReader::new(file).lines() {
        let line = line.map_err(|e| AppError::io(&path, e))?;
        // Live transcripts can end mid-record and can rewrite a step at the same index.
        if let Ok(step) = serde_json::from_str::<Step>(&line) {
            steps.insert(step.step_index, step);
        }
    }
    Ok(steps)
}

fn summaries(root: &Path) -> Result<HashMap<String, SessionMeta>, AppError> {
    let path = root.join("conversation_summaries.db");
    if !path.is_file() {
        return Ok(HashMap::new());
    }
    match read_index(&path) {
        // A closed WAL database may require writable sidecars even for a read-only query.
        // Use a temporary copy only when all committed data is in the main file.
        Err(e)
            if e.sqlite_error_code() == Some(rusqlite::ErrorCode::CannotOpen)
                && !root.join("conversation_summaries.db-wal").is_file() =>
        {
            let temp = tempfile::tempdir().map_err(|e| AppError::io(std::env::temp_dir(), e))?;
            let copy = temp.path().join("conversation_summaries.db");
            fs::copy(&path, &copy).map_err(|e| AppError::io(&path, e))?;
            Ok(read_index(&copy)?)
        }
        result => Ok(result?),
    }
}

fn read_index(path: &Path) -> rusqlite::Result<HashMap<String, SessionMeta>> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let mut query = db.prepare(
        "SELECT conversation_id, NULLIF(title, ''), preview, workspace_uris,
                CAST(round(unixepoch(last_modified_time, 'subsec') * 1000) AS INTEGER)
         FROM conversation_summaries",
    )?;
    let rows = query.query_map([], |row| {
        let id: String = row.get(0)?;
        let preview: String = row.get(2)?;
        let uris: String = row.get(3)?;
        let project_dir = serde_json::from_str::<Vec<String>>(&uris)
            .ok()
            .and_then(|uris| uris.into_iter().next())
            .and_then(|uri| url::Url::parse(&uri).ok())
            .filter(|uri| uri.scheme() == "file")
            .map(|uri| {
                uri.to_file_path().map_or_else(
                    |_| uri.path().to_owned(),
                    |p| p.to_string_lossy().into_owned(),
                )
            });
        Ok((
            id.clone(),
            SessionMeta {
                provider_id: "agy".into(),
                session_id: id.clone(),
                title: row.get(1)?,
                summary: (!preview.is_empty()).then(|| truncate_summary(&preview, 160)),
                project_dir,
                created_at: None,
                last_active_at: row.get(4)?,
                source_path: None,
                resume_command: Some(format!("agy --conversation {id}")),
            },
        ))
    })?;
    rows.collect()
}

pub fn scan_sessions() -> Vec<SessionMeta> {
    scan_root(&data_dir())
}

fn scan_root(root: &Path) -> Vec<SessionMeta> {
    let mut sessions = summaries(root).unwrap_or_else(|e| {
        log::warn!("Cannot read Antigravity session index: {e}");
        HashMap::new()
    });
    let files = transcripts(root).unwrap_or_else(|e| {
        log::warn!("Cannot list Antigravity transcripts: {e}");
        Vec::new()
    });
    for (id, path) in files {
        let source_path = Some(path.to_string_lossy().into_owned());
        if let Some(session) = sessions.get_mut(&id) {
            session.source_path = source_path;
            continue;
        }
        let steps = match read_steps(root, &path) {
            Ok(steps) => steps,
            Err(e) => {
                log::warn!("Cannot read Antigravity session {id}: {e}");
                continue;
            }
        };
        let Some((_, prompt)) = steps
            .values()
            .filter_map(Step::message)
            .find(|(role, _)| *role == "user")
        else {
            continue;
        };
        sessions.insert(
            id.clone(),
            SessionMeta {
                provider_id: "agy".into(),
                session_id: id.clone(),
                title: Some(truncate_summary(prompt, TITLE_MAX_CHARS)),
                summary: None,
                project_dir: None,
                created_at: steps.values().find_map(Step::timestamp),
                last_active_at: steps.values().rev().find_map(Step::timestamp),
                source_path,
                resume_command: Some(format!("agy --conversation {id}")),
            },
        );
    }
    sessions.into_values().collect()
}

pub fn load_messages(path: &Path) -> Result<Vec<SessionMessage>, String> {
    Ok(read_steps(&data_dir(), path)?
        .into_values()
        .filter_map(|step| {
            let (role, content) = step.message()?;
            Some(SessionMessage {
                role: role.into(),
                content: content.into(),
                ts: step.timestamp(),
            })
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn history_uses_index_metadata_and_reads_ordered_chat_from_the_transcript() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let path = root.join("brain/session-a").join(TRANSCRIPT);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, concat!(
            "{\"step_index\":2,\"type\":\"PLANNER_RESPONSE\",\"content\":\"draft\"}\n",
            "{\"step_index\":1,\"type\":\"USER_INPUT\",\"content\":\"<USER_REQUEST>hello</USER_REQUEST>context\"}\n",
            "{\"step_index\":2,\"type\":\"PLANNER_RESPONSE\",\"content\":\"reply\"}\n",
            "{\"step_index\":"
        )).unwrap();
        assert_eq!(scan_root(root)[0].title.as_deref(), Some("hello"));
        let db = Connection::open(root.join("conversation_summaries.db")).unwrap();
        db.execute_batch(
            "CREATE TABLE conversation_summaries (conversation_id, title, preview, workspace_uris, last_modified_time);
             INSERT INTO conversation_summaries VALUES ('session-a','Native title','Preview','[]','2026-11-25 03:59:22+00:00');"
        ).unwrap();
        let sessions = scan_root(root);
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].title.as_deref(), Some("Native title"));
        assert!(sessions[0].last_active_at.is_some());
        let steps = read_steps(root, Path::new(sessions[0].source_path.as_ref().unwrap())).unwrap();
        assert_eq!(
            steps.values().filter_map(Step::message).collect::<Vec<_>>(),
            [("user", "hello"), ("assistant", "reply")]
        );
    }
}
