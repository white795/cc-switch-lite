use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;

use super::providers::{
    agy, claude, codex, gemini, grokbuild, hermes, mcode, openclaw, opencode, pi,
    utils::{truncate_summary, TITLE_MAX_CHARS},
};
use super::SessionMeta;

const PROVIDERS: [&str; 10] = [
    "codex",
    "claude",
    "agy",
    "pi",
    "opencode",
    "openclaw",
    "gemini",
    "hermes",
    "grokbuild",
    "mcode",
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionPage {
    pub sessions: Vec<SessionMeta>,
    pub has_more: bool,
}

enum FileSource {
    Codex,
    Claude,
    Pi,
    Agy { root: PathBuf, id: String },
}

impl FileSource {
    fn provider_id(&self) -> &'static str {
        match self {
            Self::Codex => "codex",
            Self::Claude => "claude",
            Self::Pi => "pi",
            Self::Agy { .. } => "agy",
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Revision {
    modified: SystemTime,
    len: u64,
}

impl Revision {
    fn read(path: &Path) -> Option<Self> {
        Self::from_metadata(&path.metadata().ok()?)
    }

    fn from_metadata(metadata: &std::fs::Metadata) -> Option<Self> {
        Some(Self {
            modified: metadata.modified().ok()?,
            len: metadata.len(),
        })
    }
}

enum Candidate {
    File {
        source: FileSource,
        path: PathBuf,
        revision: Revision,
    },
    Indexed(SessionMeta),
}

impl Candidate {
    fn file(source: FileSource, path: PathBuf) -> Option<Self> {
        let revision = Revision::read(&path)?;
        Some(Self::File {
            source,
            path,
            revision,
        })
    }

    fn order(&self) -> (i64, &str, &str) {
        match self {
            Self::File {
                source,
                path,
                revision,
            } => (
                revision
                    .modified
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis() as i64,
                source.provider_id(),
                path.to_str().unwrap_or_default(),
            ),
            Self::Indexed(meta) => (
                meta.last_active_at.or(meta.created_at).unwrap_or(0),
                &meta.provider_id,
                &meta.session_id,
            ),
        }
    }
}

type MetadataCache = HashMap<(&'static str, PathBuf), (Revision, Option<SessionMeta>)>;
static CACHE: LazyLock<Mutex<MetadataCache>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn candidates(provider: &str) -> Vec<Candidate> {
    match provider {
        "codex" => codex::session_files()
            .into_iter()
            .filter_map(|(path, metadata)| {
                Some(Candidate::File {
                    source: FileSource::Codex,
                    path,
                    revision: Revision::from_metadata(&metadata)?,
                })
            })
            .collect(),
        "claude" => claude::session_files()
            .into_iter()
            .filter_map(|path| Candidate::file(FileSource::Claude, path))
            .collect(),
        "pi" => pi::session_files()
            .unwrap_or_else(|error| {
                log::warn!("Cannot list Pi sessions: {error}");
                Vec::new()
            })
            .into_iter()
            .filter_map(|path| Candidate::file(FileSource::Pi, path))
            .collect(),
        "agy" => {
            let root = agy::data_dir();
            let mut indexed = agy::summaries(&root).unwrap_or_else(|error| {
                log::warn!("Cannot read Antigravity session index: {error}");
                HashMap::new()
            });
            let files = agy::transcripts(&root).unwrap_or_else(|error| {
                log::warn!("Cannot list Antigravity transcripts: {error}");
                Vec::new()
            });
            let mut result = Vec::new();
            for (id, path) in files {
                if let Some(meta) = indexed.get_mut(&id) {
                    meta.source_path = Some(path.to_string_lossy().into_owned());
                } else if let Some(file) = Candidate::file(
                    FileSource::Agy {
                        root: root.clone(),
                        id,
                    },
                    path,
                ) {
                    result.push(file);
                }
            }
            result.extend(indexed.into_values().map(Candidate::Indexed));
            result
        }
        // Other providers keep their existing scanners.
        _ => {
            let sessions = match provider {
                "opencode" => opencode::scan_sessions(),
                "openclaw" => openclaw::scan_sessions(),
                "gemini" => gemini::scan_sessions(),
                "hermes" => hermes::scan_sessions(),
                "grokbuild" => grokbuild::scan_sessions(),
                "mcode" => mcode::scan_sessions(),
                _ => unreachable!(),
            };
            sessions.into_iter().map(Candidate::Indexed).collect()
        }
    }
}

/// Return a growing prefix, rather than offsets into a changing live directory.
/// Only the requested prefix and one lookahead session are parsed. File mtime is
/// the discovery hint, so a resumed session in an old date directory is included.
pub fn list_page(provider: Option<&str>, limit: usize) -> Result<SessionPage, String> {
    let started = Instant::now();
    if limit == 0 {
        return Err("Session page limit must be positive".into());
    }
    let providers = match provider {
        None | Some("all") => PROVIDERS.to_vec(),
        Some(provider) if PROVIDERS.contains(&provider) => vec![provider],
        Some(provider) => return Err(format!("Unsupported provider: {provider}")),
    };
    let candidates: Vec<_> = std::thread::scope(|scope| {
        let jobs: Vec<_> = providers
            .iter()
            .map(|provider| scope.spawn(move || candidates(provider)))
            .collect();
        jobs.into_iter()
            .flat_map(|job| job.join().unwrap_or_default())
            .collect()
    });
    let discovered_at = Instant::now();
    let candidate_count = candidates.len();
    let titles = if providers.contains(&"codex") {
        codex::load_index_titles()
    } else {
        HashMap::new()
    };
    let indexed_at = Instant::now();
    let mut cache = CACHE.lock().map_err(|e| e.to_string())?;
    let present: HashSet<_> = candidates
        .iter()
        .filter_map(|candidate| match candidate {
            Candidate::File { source, path, .. } => Some((source.provider_id(), path.clone())),
            Candidate::Indexed(_) => None,
        })
        .collect();
    cache.retain(|key, _| !providers.contains(&key.0) || present.contains(key));
    let page = read_page(candidates, limit, &titles, &mut cache);
    log::info!(
        "[SESSION-PERF] list provider={} limit={limit} candidates={candidate_count} discovery_ms={} index_ms={} metadata_ms={} total_ms={}",
        provider.unwrap_or("all"),
        discovered_at.duration_since(started).as_millis(),
        indexed_at.duration_since(discovered_at).as_millis(),
        indexed_at.elapsed().as_millis(),
        started.elapsed().as_millis()
    );
    Ok(page)
}

fn read_page(
    mut candidates: Vec<Candidate>,
    limit: usize,
    titles: &HashMap<String, String>,
    cache: &mut MetadataCache,
) -> SessionPage {
    candidates.sort_by(|a, b| b.order().cmp(&a.order()));
    let mut sessions = Vec::new();
    let mut has_more = false;
    for candidate in candidates {
        let meta = match candidate {
            Candidate::Indexed(meta) => Some(meta),
            Candidate::File {
                source,
                path,
                revision,
            } => {
                let key = (source.provider_id(), path.clone());
                if let Some((_, meta)) = cache.get(&key).filter(|(r, _)| *r == revision) {
                    meta.clone()
                } else {
                    let meta = match source {
                        FileSource::Codex => codex::parse_session(&path),
                        FileSource::Claude => claude::parse_session(&path),
                        FileSource::Pi => pi::parse_session(&path)
                            .map_err(|e| {
                                log::debug!("Skipping invalid Pi session {}: {e}", path.display())
                            })
                            .ok(),
                        FileSource::Agy { root, id } => agy::parse_transcript(&root, &id, &path),
                    };
                    if Revision::read(&path) == Some(revision) {
                        cache.insert(key, (revision, meta.clone()));
                    }
                    meta
                }
            }
        };
        if let Some(mut meta) = meta {
            if sessions.len() == limit {
                has_more = true;
                break;
            }
            if meta.provider_id == "codex" {
                if let Some(title) = titles.get(&meta.session_id) {
                    meta.title = Some(truncate_summary(title, TITLE_MAX_CHARS));
                }
            }
            sessions.push(meta);
        }
    }
    sessions.sort_by_key(|meta| {
        std::cmp::Reverse(meta.last_active_at.or(meta.created_at).unwrap_or(0))
    });
    SessionPage { sessions, has_more }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::{self, File};
    use std::io::Write;
    use std::time::Duration;

    fn write_codex(path: &Path, index: u64, subagent: bool) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut file = File::create(path).unwrap();
        writeln!(file, "{}", serde_json::json!({
            "timestamp": 2_000_000_000 + index,
            "type": "session_meta",
            "payload": {"id": format!("session-{index}"), "cwd": "/project",
                "source": if subagent { serde_json::json!({"subagent": "review"}) } else { serde_json::json!("cli") }}
        })).unwrap();
        file.set_modified(UNIX_EPOCH + Duration::from_secs(2_000_000_000 + index))
            .unwrap();
    }

    fn codex_candidates(paths: &[PathBuf]) -> Vec<Candidate> {
        paths
            .iter()
            .filter_map(|path| Candidate::file(FileSource::Codex, path.clone()))
            .collect()
    }

    #[test]
    fn pages_parse_only_the_requested_prefix_and_reuse_unchanged_metadata() {
        let temp = tempfile::tempdir().unwrap();
        let paths: Vec<_> = (0..120)
            .map(|i| {
                let path = temp.path().join(format!("session-{i}.jsonl"));
                write_codex(&path, i, false);
                path
            })
            .collect();
        let mut cache = MetadataCache::new();
        let first = read_page(codex_candidates(&paths), 50, &HashMap::new(), &mut cache);
        assert_eq!(first.sessions.len(), 50);
        assert_eq!(first.sessions[0].session_id, "session-119");
        assert!(first.has_more);
        assert_eq!(cache.len(), 51); // One lookahead, no reads of the other 69 logs.

        // Parsing this unchanged revision again would fail after removal. The
        // captured candidates exercise the cache hit without mocking a parser.
        let captured = codex_candidates(&paths);
        fs::remove_file(&paths[119]).unwrap();
        let more = read_page(captured, 100, &HashMap::new(), &mut cache);
        assert_eq!(more.sessions.len(), 100);
        assert_eq!(more.sessions[0].session_id, "session-119");
        assert!(more.has_more);
        assert_eq!(cache.len(), 101);

        let all = read_page(codex_candidates(&paths), 150, &HashMap::new(), &mut cache);
        assert_eq!(all.sessions.len(), 119);
        assert!(!all.has_more);
        assert!(all.sessions.iter().all(|s| s.session_id != "session-119"));
    }

    #[test]
    fn resumed_old_directories_and_invalid_rows_do_not_hide_recent_sessions() {
        let temp = tempfile::tempdir().unwrap();
        let paths = [
            temp.path().join("2020/old.jsonl"),
            temp.path().join("2026/new.jsonl"),
            temp.path().join("agent.jsonl"),
        ];
        write_codex(&paths[0], 100, false);
        write_codex(&paths[1], 10, false);
        write_codex(&paths[2], 200, true);
        let mut cache = MetadataCache::new();
        let page = read_page(codex_candidates(&paths), 1, &HashMap::new(), &mut cache);
        assert_eq!(page.sessions[0].session_id, "session-100");
        assert!(page.has_more);
        assert_eq!(cache.len(), 3);

        write_codex(&paths[1], 300, false);
        let titles = HashMap::from([("session-300".into(), "Renamed thread".into())]);
        let refreshed = read_page(codex_candidates(&paths), 2, &titles, &mut cache);
        assert_eq!(refreshed.sessions[0].session_id, "session-300");
        assert_eq!(
            refreshed.sessions[0].title.as_deref(),
            Some("Renamed thread")
        );
        assert!(!refreshed.has_more);
    }

    #[test]
    fn claude_pi_and_unindexed_agy_are_parsed_on_demand() {
        let temp = tempfile::tempdir().unwrap();
        let claude_path = temp.path().join("claude.jsonl");
        fs::write(&claude_path, r#"{"sessionId":"claude-id","timestamp":"2026-01-01T00:00:00Z","message":{"role":"user","content":"Claude title"}}"#).unwrap();
        let pi_path = temp.path().join("pi.jsonl");
        fs::write(&pi_path, "{\"type\":\"session\",\"version\":3,\"id\":\"pi-id\",\"cwd\":\"/project\"}\n{\"type\":\"message\",\"id\":\"m1\",\"parentId\":null,\"message\":{\"role\":\"user\",\"content\":\"Pi title\"}}\n").unwrap();
        let agy_path = temp
            .path()
            .join("brain/agy-id/.system_generated/logs/transcript_full.jsonl");
        fs::create_dir_all(agy_path.parent().unwrap()).unwrap();
        fs::write(
            &agy_path,
            r#"{"step_index":0,"type":"USER_INPUT","content":"AGY title"}"#,
        )
        .unwrap();
        let candidates = vec![
            Candidate::file(FileSource::Claude, claude_path).unwrap(),
            Candidate::file(FileSource::Pi, pi_path).unwrap(),
            Candidate::file(
                FileSource::Agy {
                    root: temp.path().into(),
                    id: "agy-id".into(),
                },
                agy_path,
            )
            .unwrap(),
        ];
        let mut cache = MetadataCache::new();
        let page = read_page(candidates, 50, &HashMap::new(), &mut cache);
        assert_eq!(page.sessions.len(), 3);
        assert_eq!(cache.len(), 3);
        for (provider, title) in [
            ("claude", "Claude title"),
            ("pi", "Pi title"),
            ("agy", "AGY title"),
        ] {
            assert_eq!(
                page.sessions
                    .iter()
                    .find(|s| s.provider_id == provider)
                    .unwrap()
                    .title
                    .as_deref(),
                Some(title)
            );
        }
    }
}
