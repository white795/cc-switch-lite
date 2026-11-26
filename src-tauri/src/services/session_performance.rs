use super::{session_usage, session_usage_codex, session_usage_pi};
use crate::error::AppError;
use crate::session_manager::providers::{agy, pi};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::SystemTime;

mod agy_native;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionTiming {
    pub elapsed_ms: Option<u64>,
    pub first_token_ms: Option<u64>,
    pub generation_ms: Option<u64>,
    // For Codex this is the content token count paired with the measured text interval.
    pub output_tokens: u64,
}

#[derive(Default)]
pub(super) struct FileTimings {
    // Codex reports latency per turn and text streaming per response.
    requests: HashMap<String, (usize, Option<TextTiming>)>,
    samples: Vec<Sample>,
}

#[derive(Clone, Copy, Default)]
pub(super) struct TextTiming {
    pub tokens: u64,
    pub ms: u64,
}

struct Sample {
    model: String,
    id: String,
    timing: SessionTiming,
    last_request: Option<String>,
}

impl FileTimings {
    pub(super) fn add(
        &mut self,
        model: String,
        sample_id: String,
        timing: SessionTiming,
        requests: impl IntoIterator<Item = (String, Option<TextTiming>)>,
    ) {
        let mut last_request = None;
        for (id, text) in requests {
            last_request = Some(id.clone());
            self.requests.insert(id, (self.samples.len(), text));
        }
        self.samples.push(Sample {
            model,
            id: sample_id,
            timing,
            last_request,
        });
    }

    pub(super) fn request(&mut self, model: String, id: String, timing: SessionTiming) {
        self.add(model, id.clone(), timing, [(id, None)]);
    }
}

fn claude_file(path: &Path) -> Result<FileTimings, AppError> {
    #[derive(Default)]
    struct Blocks {
        input_at: Option<i64>,
        first: Option<i64>,
        last: Option<i64>,
        finished: bool,
        interrupted: bool,
        model: String,
        output: u64,
        messages: HashSet<String>,
    }
    let file = fs::File::open(path).map_err(|e| AppError::io(path, e))?;
    let mut starts = HashMap::new();
    let mut inputs = HashMap::new();
    let mut groups: HashMap<String, Blocks> = HashMap::new();
    for line in BufReader::new(file).lines() {
        let line = line.map_err(|e| AppError::io(path, e))?;
        if !["\"api-request\"", "\"assistant\"", "\"user\""]
            .iter()
            .any(|tag| line.contains(tag))
        {
            continue;
        }
        let Ok(row) = serde_json::from_str::<serde_json::Value>(&line) else {
            continue;
        };
        let Some(ts) = row["timestamp"]
            .as_str()
            .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
        else {
            continue;
        };
        let ts = ts.timestamp_millis();
        if row["type"] == "api-request" {
            if let Some(id) = row["id"].as_str() {
                starts.insert(id.to_owned(), ts);
            }
            continue;
        }
        let msg = &row["message"];
        if row["type"] == "user" && msg["role"] == "user" && row["isMeta"] != true {
            if let Some(id) = row["uuid"].as_str() {
                inputs.insert(id.to_owned(), ts);
            }
            continue;
        }
        if row["type"] != "assistant" {
            continue;
        }
        let Some(id) = msg["id"].as_str() else {
            continue;
        };
        let reference = row["requestRef"].as_str().unwrap_or(id);
        let block = groups.entry(reference.to_owned()).or_default();
        if block.input_at.is_none() {
            block.input_at = row["parentUuid"]
                .as_str()
                .and_then(|p| inputs.get(p))
                .copied();
        }
        block.interrupted |= row["isApiErrorMessage"] == true || row["isAbortedMidStream"] == true;
        block.finished |= msg["stop_reason"].as_str().is_some();
        block.messages.insert(format!(
            "{}{id}",
            crate::proxy::usage::parser::SESSION_REQUEST_ID_PREFIX
        ));
        block.model = msg["model"].as_str().unwrap_or("unknown").to_owned();
        // Usage is repeated across blocks of the same response.
        block.output = block
            .output
            .max(msg["usage"]["output_tokens"].as_u64().unwrap_or(0));
        block.last = Some(block.last.map_or(ts, |last| last.max(ts)));
        if msg["content"].as_array().is_some_and(|parts| {
            parts.iter().any(|p| match p["type"].as_str() {
                Some("text") => p["text"].as_str().is_some_and(|s| !s.is_empty()),
                Some("thinking") => p["thinking"].as_str().is_some_and(|s| !s.is_empty()),
                Some("tool_use" | "redacted_thinking") => true,
                _ => false,
            })
        }) {
            block.first = Some(block.first.map_or(ts, |first| first.min(ts)));
        }
    }
    let mut result = FileTimings::default();
    for (reference, block) in groups {
        if block.interrupted {
            continue;
        }
        let Some(start) = starts.get(&reference).copied().or(block.input_at) else {
            continue;
        };
        let since_start = |ts: i64| u64::try_from(ts - start).ok();
        let timing = SessionTiming {
            elapsed_ms: block.last.filter(|_| block.finished).and_then(since_start),
            first_token_ms: block.first.and_then(since_start),
            output_tokens: block.output,
            generation_ms: None,
        };
        if timing.elapsed_ms.is_some() || timing.first_token_ms.is_some() {
            result.add(
                block.model,
                reference,
                timing,
                block.messages.into_iter().map(|id| (id, None)),
            );
        }
    }
    Ok(result)
}

#[derive(Clone, Debug, PartialEq)]
struct Stamp(Option<SystemTime>, u64);

fn stamp(path: &Path) -> Option<Stamp> {
    let meta = path.metadata().ok()?;
    Some(Stamp(meta.modified().ok(), meta.len()))
}

struct SourceFile {
    path: PathBuf,
    agy_db: Option<PathBuf>,
}

fn files(app: &str) -> Result<Vec<SourceFile>, AppError> {
    let paths = match app {
        "agy" => {
            let root = agy::data_dir();
            return Ok(agy::transcripts(&root)?
                .into_iter()
                .map(|(id, path)| SourceFile {
                    path,
                    agy_db: Some(root.join("conversations").join(format!("{id}.db"))),
                })
                .collect());
        }
        "claude" => session_usage::collect_jsonl_files(
            &crate::config::get_claude_config_dir().join("projects"),
        ),
        "codex" => session_usage_codex::collect_codex_session_files(
            &crate::codex_config::get_codex_config_dir(),
        ),
        "pi" => pi::session_files().map_err(AppError::Config)?,
        _ => Vec::new(),
    };
    Ok(paths
        .into_iter()
        .map(|path| SourceFile { path, agy_db: None })
        .collect())
}

type Revision = [Option<Stamp>; 3];
type Cache = HashMap<(String, PathBuf), (Revision, Arc<FileTimings>)>;
static CACHE: LazyLock<Mutex<Cache>> = LazyLock::new(Mutex::default);

impl SourceFile {
    fn revision(&self) -> Revision {
        [
            stamp(&self.path),
            self.agy_db.as_deref().and_then(stamp),
            self.agy_db
                .as_ref()
                .and_then(|db| stamp(&db.with_extension("db-wal"))),
        ]
    }

    fn read(&self, app: &str) -> Result<Arc<FileTimings>, AppError> {
        let revision = self.revision();
        let key = (app.to_owned(), self.path.clone());
        if let Some((_, data)) = CACHE.lock()?.get(&key).filter(|(rev, _)| rev == &revision) {
            return Ok(Arc::clone(data));
        }
        let data = Arc::new(match app {
            "agy" => agy_native::read(&self.path, self.agy_db.as_ref().unwrap())?,
            "claude" => claude_file(&self.path)?,
            "codex" => session_usage_codex::performance_file(&self.path)?,
            "pi" => session_usage_pi::performance_file(&self.path)?,
            _ => unreachable!(),
        });
        if self.revision() == revision {
            CACHE.lock()?.insert(key, (revision, Arc::clone(&data)));
        }
        Ok(data)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PerformanceSummary {
    pub app: String,
    pub model: String,
    pub median_first_ms: Option<f64>,
    pub first_samples: usize,
    pub tokens_per_second: Option<f64>,
    pub speed_samples: usize,
}

#[derive(Default)]
struct Totals {
    first: Vec<u64>,
    output: u64,
    ms: u64,
    speeds: usize,
}

impl Totals {
    fn push(&mut self, timing: &SessionTiming, app: &str) {
        if let Some(ms) = timing.first_token_ms {
            self.first.push(ms);
        }
        let span = if matches!(app, "claude" | "pi") {
            timing.elapsed_ms
        } else {
            timing.generation_ms
        };
        if let Some(ms) = span.filter(|ms| *ms > 0 && timing.output_tokens > 0) {
            self.output += timing.output_tokens;
            self.ms += ms;
            self.speeds += 1;
        }
    }

    fn finish(mut self, app: String, model: String) -> PerformanceSummary {
        self.first.sort_unstable();
        let n = self.first.len();
        PerformanceSummary {
            app,
            model,
            median_first_ms: (n > 0)
                .then(|| (self.first[(n - 1) / 2] as f64 + self.first[n / 2] as f64) / 2.0),
            first_samples: n,
            tokens_per_second: (self.ms > 0).then(|| self.output as f64 * 1000.0 / self.ms as f64),
            speed_samples: self.speeds,
        }
    }
}

pub fn session_summary(app: &str, source_path: &Path) -> Result<Vec<PerformanceSummary>, AppError> {
    let Some(file) = files(app)?.into_iter().find(|f| f.path == source_path) else {
        return Ok(Vec::new());
    };
    let data = file.read(app)?;
    let mut groups = BTreeMap::<String, Totals>::new();
    let mut seen = HashSet::new();
    for sample in &data.samples {
        if seen.insert(&sample.id) {
            groups
                .entry(sample.model.clone())
                .or_default()
                .push(&sample.timing, app);
        }
    }
    Ok(groups
        .into_iter()
        .map(|(model, sum)| sum.finish(app.into(), model))
        .collect())
}

pub(super) struct RequestRef {
    pub id: String,
    pub source: String,
    pub session: Option<String>,
    pub model: String,
}

fn app_for_source(source: &str) -> Option<&'static str> {
    match source {
        "agy_session" => Some("agy"),
        "session_log" => Some("claude"),
        "codex_session" => Some("codex"),
        "pi_session" => Some("pi"),
        _ => None,
    }
}

// Use only files discovered by the existing session importers. In particular a
// Codex request id names the physical rollout, also after a revert or fork.
fn visit_requests(
    keys: &[RequestRef],
    mut visit: impl FnMut(&RequestRef, &str, &Sample, Option<TextTiming>),
) {
    for app in ["agy", "codex", "claude", "pi"] {
        let mut wanted: HashMap<_, _> = keys
            .iter()
            .filter(|k| app_for_source(&k.source) == Some(app))
            .map(|k| (k.id.as_str(), k))
            .collect();
        if wanted.is_empty() {
            continue;
        }
        let sessions: HashSet<_> = wanted
            .values()
            .filter_map(|k| k.session.as_deref())
            .collect();
        let unknown_session = wanted.values().any(|k| k.session.is_none());
        let rollouts: HashSet<_> = wanted
            .keys()
            .filter_map(|id| {
                id.strip_prefix("codex_session:thread-v1:")?
                    .rsplit_once(':')
                    .map(|(thread, _)| thread)
            })
            .collect();
        let mut candidates = match files(app) {
            Ok(files) => files,
            Err(e) => {
                log::warn!("Cannot discover {app} session timings: {e}");
                continue;
            }
        };
        if app == "pi" {
            // Pi normally includes its session id in the filename. Check those
            // files first, but still resolve renamed files and forked entries.
            candidates.sort_by_key(|f| {
                !f.path
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .is_some_and(|s| sessions.contains(s.rsplit('_').next().unwrap_or(s)))
            });
        }
        for file in candidates {
            if wanted.is_empty() {
                break;
            }
            let stem = file
                .path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or_default();
            let matches = match app {
                "codex" => session_usage_codex::thread_id_from_filename(&file.path)
                    .is_some_and(|id| rollouts.contains(id.as_str())),
                "agy" => {
                    unknown_session
                        || file
                            .agy_db
                            .as_ref()
                            .and_then(|f| f.file_stem()?.to_str())
                            .is_some_and(|s| sessions.contains(s))
                }
                "claude" => {
                    unknown_session
                        || sessions.contains(stem)
                        || file
                            .path
                            .ancestors()
                            .skip(1)
                            .filter_map(|p| p.file_name()?.to_str())
                            .any(|s| sessions.contains(s))
                }
                _ => true,
            };
            if !matches {
                continue;
            }
            let data = match file.read(app) {
                Ok(data) => data,
                Err(e) => {
                    log::warn!(
                        "Cannot read session timings for {}: {e}",
                        file.path.display()
                    );
                    continue;
                }
            };
            for (id, (slot, text)) in &data.requests {
                if let Some(key) = wanted.remove(id.as_str()) {
                    visit(key, app, &data.samples[*slot], *text);
                }
            }
        }
    }
}

pub fn enrich_logs(logs: &mut [super::usage_stats::RequestLogDetail]) {
    let keys: Vec<_> = logs
        .iter()
        .filter_map(|log| {
            Some(RequestRef {
                id: log.request_id.clone(),
                source: log.data_source.clone()?,
                session: log.session_id.clone(),
                model: String::new(),
            })
        })
        .collect();
    let mut found = HashMap::new();
    visit_requests(&keys, |key, app, sample, text| {
        let mut timing = sample.timing.clone();
        if app == "codex" {
            timing.output_tokens = text.map_or(0, |s| s.tokens);
            timing.generation_ms = text.map(|s| s.ms);
        }
        found.insert(key.id.clone(), timing);
    });
    for log in logs {
        log.session_timing = found.remove(&log.request_id);
    }
}

pub(super) fn model_summaries(keys: &[RequestRef]) -> Vec<PerformanceSummary> {
    let mut groups = BTreeMap::<(String, String), Totals>::new();
    let mut seen = HashSet::new();
    visit_requests(keys, |key, app, sample, _| {
        // Attribute a turn to its last billed request so adjacent date ranges
        // cannot both count it. A multi-model turn has no single model speed.
        if app == "codex"
            && (sample.last_request.as_deref() != Some(&key.id) || sample.model == "mixed")
        {
            return;
        }
        if seen.insert((app.to_owned(), sample.id.clone())) {
            groups
                .entry((app.into(), key.model.clone()))
                .or_default()
                .push(&sample.timing, app);
        }
    });
    groups
        .into_iter()
        .map(|((app, model), sum)| sum.finish(app, model))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::Write;

    #[test]
    fn claude_pairs_interleaved_requests_and_keeps_first_block_separate_from_speed() {
        let mut file = tempfile::NamedTempFile::new().unwrap();
        for (reference, second) in [("a", 1), ("b", 2)] {
            writeln!(file, "{}", json!({"type":"api-request","id":reference,"timestamp":format!("2026-11-01T01:00:0{second}Z")})).unwrap();
        }
        for (id, second, tokens, end) in
            [("a", 3, 2, false), ("b", 4, 10, true), ("a", 6, 15, true)]
        {
            writeln!(file, "{}", json!({"type":"assistant","requestRef":id,"timestamp":format!("2026-11-01T01:00:0{second}Z"),"message":{"id":id,"model":"m","content":[{"type":"text","text":"reply"}],"stop_reason":end.then_some("end_turn"),"usage":{"output_tokens":tokens}}})).unwrap();
        }
        let data = claude_file(file.path()).unwrap();
        let mut sum = Totals::default();
        for s in &data.samples {
            sum.push(&s.timing, "claude");
        }
        let summary = sum.finish("claude".into(), "m".into());
        assert_eq!(summary.first_samples, 2);
        assert_eq!(summary.median_first_ms, Some(2000.0));
        assert_eq!(summary.tokens_per_second, Some(25000.0 / 7000.0));
        let a = &data.samples[data.requests["session:a"].0].timing;
        assert_eq!(
            (a.elapsed_ms, a.generation_ms, a.output_tokens),
            (Some(5000), None, 15)
        );
    }

    #[test]
    fn codex_pairs_visible_text_with_its_billed_response_and_keeps_turn_latency() {
        let temp = tempfile::tempdir().unwrap();
        let thread = "00000000-0000-4000-8000-000000000111";
        let path = temp.path().join(format!("rollout-{thread}.jsonl"));
        let mut file = fs::File::create(&path).unwrap();
        let mut emit = |kind: &str, payload| {
            writeln!(file, "{}", json!({"type":kind,"payload":payload})).unwrap()
        };
        emit("session_meta", json!({"id":thread}));
        emit("event_msg", json!({"type":"task_started","turn_id":"old"}));
        emit("event_msg", json!({"type":"turn_aborted"}));
        emit("event_msg", json!({"type":"task_started","turn_id":"turn"}));
        emit("turn_context", json!({"turn_id":"turn","model":"m"}));
        for (kind, start, end, visible, output) in [
            ("Reasoning", 1000, 1001, None, 2908),
            ("AgentMessage", 2000, 5937, Some(226), 743),
        ] {
            let usage = json!({"input_tokens":1,"output_tokens":output});
            let item = json!({"type":"item_completed","thread_id":thread,"turn_id":"turn","started_at_ms":start,"completed_at_ms":end,"content_token_count":visible,"item":{"id":kind,"type":kind}});
            emit("event_msg", item.clone());
            emit("event_msg", item);
            emit(
                "token_usage_record",
                json!({"thread_id":thread,"turn_id":"turn","response_id":kind,"usage":usage}),
            );
            emit(
                "event_msg",
                json!({"type":"token_count","info":{"last_token_usage":usage}}),
            );
        }
        emit(
            "event_msg",
            json!({"type":"item_completed","thread_id":thread,"turn_id":"turn","started_at_ms":5000,"completed_at_ms":9000,"item":{"type":"CommandExecution"}}),
        );
        emit(
            "event_msg",
            json!({"type":"task_complete","turn_id":"turn","duration_ms":9000,"time_to_first_token_ms":1000}),
        );
        let data = session_usage_codex::performance_file(&path).unwrap();
        assert_eq!((data.requests.len(), data.samples.len()), (2, 1));
        let sample = &data.samples[0];
        assert_eq!(
            sample.last_request,
            Some(format!("codex_session:thread-v1:{thread}:2"))
        );
        assert_eq!(
            (
                sample.timing.first_token_ms,
                sample.timing.generation_ms,
                sample.timing.output_tokens
            ),
            (Some(1000), Some(3937), 226)
        );
        assert!(
            data.requests[&format!("codex_session:thread-v1:{thread}:1")]
                .1
                .is_none()
        );
        let text = data.requests[&format!("codex_session:thread-v1:{thread}:2")]
            .1
            .unwrap();
        assert_eq!((text.tokens, text.ms), (226, 3937));
    }
}
