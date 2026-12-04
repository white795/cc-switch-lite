use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::Path;
use std::time::Instant;

use serde::{Deserialize, Serialize};

use super::{
    providers::{claude, codex},
    SessionMessage,
};

const PAGE_SIZE: usize = 20;

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageCursor {
    offset: u64,
    file_size: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MessagePage {
    pub messages: Vec<SessionMessage>,
    pub next_cursor: Option<MessageCursor>,
}

pub fn load_page(
    provider: &str,
    path: &Path,
    cursor: Option<MessageCursor>,
) -> Result<MessagePage, String> {
    let started = Instant::now();
    let parse = match provider {
        "codex" => codex::parse_message_line,
        "claude" => claude::parse_message_line,
        _ => return Err(format!("Message paging is not supported for {provider}")),
    };
    let mut file = File::open(path).map_err(|e| format!("Failed to open session file: {e}"))?;
    let current_size = file
        .metadata()
        .map_err(|e| format!("Failed to inspect session file: {e}"))?
        .len();
    let MessageCursor {
        mut offset,
        file_size,
    } = cursor.unwrap_or(MessageCursor {
        offset: 0,
        file_size: current_size,
    });
    if offset > file_size || file_size > current_size {
        return Err(
            "Session file changed; refresh the session before loading more messages".into(),
        );
    }
    file.seek(SeekFrom::Start(offset))
        .map_err(|e| format!("Failed to seek session file: {e}"))?;
    let start_offset = offset;
    // Fix the read boundary for this browsing pass. Later appends appear on refresh.
    let mut reader = BufReader::with_capacity(64 * 1024, file.take(file_size - offset));
    let mut messages = Vec::new();
    let mut line = Vec::new();
    while messages.len() < PAGE_SIZE {
        line.clear();
        let read = reader
            .read_until(b'\n', &mut line)
            .map_err(|e| format!("Failed to read session file: {e}"))?;
        if read == 0 {
            break;
        }
        offset += read as u64;
        if let Some(message) = parse(&line) {
            messages.push(message);
        }
    }
    log::info!(
        "[SESSION-PERF] messages provider={provider} offset={start_offset} bytes={} count={} elapsed_ms={}",
        offset - start_offset,
        messages.len(),
        started.elapsed().as_millis()
    );
    Ok(MessagePage {
        messages,
        next_cursor: (offset < file_size).then_some(MessageCursor { offset, file_size }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs::{self, OpenOptions};
    use std::io::Write;

    fn write_messages(path: &Path, provider: &str, count: usize) {
        let mut file = File::create(path).unwrap();
        for index in 0..count {
            writeln!(file, "not json").unwrap();
            writeln!(
                file,
                "{}",
                json!({"type":"event_msg","payload":{"type":"token_count"},"isMeta":true})
            )
            .unwrap();
            let message = if provider == "codex" {
                json!({"type":"response_item","timestamp":index,"payload":{
                    "type":"message","role":if index % 2 == 0 {"user"} else {"assistant"},"content":format!("消息 {index} 🌸")
                }})
            } else {
                json!({"timestamp":index,"message":{
                    "role":"user","content":[{"type":"tool_result","content":format!("结果 {index}")}]
                }})
            };
            writeln!(file, "{message}").unwrap();
        }
    }

    #[test]
    fn paged_messages_match_the_full_reader_without_reading_the_tail_on_first_open() {
        let temp = tempfile::tempdir().unwrap();
        for provider in ["codex", "claude"] {
            let path = temp.path().join(format!("{provider}.jsonl"));
            write_messages(&path, provider, 45);
            let first = load_page(provider, &path, None).unwrap();
            assert_eq!(first.messages.len(), 20);
            let cursor = first.next_cursor.unwrap();
            assert!(cursor.offset < cursor.file_size / 2);
            let second = load_page(provider, &path, Some(cursor)).unwrap();
            assert_eq!(second.messages.len(), 20);
            let third = load_page(provider, &path, second.next_cursor).unwrap();
            assert_eq!(third.messages.len(), 5);
            assert!(third.next_cursor.is_none());
            let paged: Vec<_> = first
                .messages
                .into_iter()
                .chain(second.messages)
                .chain(third.messages)
                .collect();
            let complete = if provider == "codex" {
                codex::load_messages(&path)
            } else {
                claude::load_messages(&path)
            }
            .unwrap();
            assert_eq!(
                serde_json::to_value(paged).unwrap(),
                serde_json::to_value(complete).unwrap()
            );
        }
    }

    #[test]
    fn later_appends_wait_for_refresh_and_truncation_requires_a_new_cursor() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("session.jsonl");
        write_messages(&path, "codex", 21);
        let first = load_page("codex", &path, None).unwrap();
        let cursor = first.next_cursor.unwrap();
        let mut writer = OpenOptions::new().append(true).open(&path).unwrap();
        writeln!(writer, "{}", json!({"type":"response_item","payload":{"type":"function_call_output","output":"new result"}})).unwrap();
        let old = load_page("codex", &path, Some(cursor)).unwrap();
        assert_eq!(old.messages.len(), 1);
        assert!(old.next_cursor.is_none());
        let fresh = load_page("codex", &path, None).unwrap();
        let more = load_page("codex", &path, fresh.next_cursor).unwrap();
        assert_eq!(more.messages.len(), 2);
        assert_eq!(more.messages[1].content, "new result");
        drop(writer);
        write_messages(&path, "codex", 1);
        assert!(load_page("codex", &path, Some(cursor))
            .unwrap_err()
            .contains("refresh"));
    }

    #[test]
    fn incomplete_tail_is_ignored_and_valid_unterminated_messages_are_preserved() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("session.jsonl");
        fs::write(&path, b"{\"type\":\"response_item\",\"payload\":{\"type\":\"message\",\"role\":\"user\",\"content\":\"hello\"}}").unwrap();
        let page = load_page("codex", &path, None).unwrap();
        assert_eq!(page.messages[0].content, "hello");
        assert!(page.next_cursor.is_none());
        let mut writer = OpenOptions::new().append(true).open(&path).unwrap();
        writer
            .write_all(b"\n{\"type\":\"response_item\",\"payload\":\"\xe6")
            .unwrap();
        let page = load_page("codex", &path, None).unwrap();
        assert_eq!(page.messages.len(), 1);
        assert!(page.next_cursor.is_none());
    }
}
