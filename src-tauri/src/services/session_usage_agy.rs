use super::session_usage::{
    load_sync_cursors, metadata_modified_nanos, SessionSyncResult, SyncCursor,
};
use super::sql_helpers::INPUT_TOKEN_SEMANTICS_FRESH;
use super::usage_stats::find_model_pricing;
use crate::database::{lock_conn, Database};
use crate::error::AppError;
use crate::proxy::usage::{calculator::CostCalculator, parser::TokenUsage};
use crate::session_manager::providers::agy;
use rusqlite::params;
use rust_decimal::Decimal;
use std::collections::HashMap;
use std::path::Path;

pub fn sync_agy_usage(db: &Database) -> Result<SessionSyncResult, AppError> {
    sync_dir(db, &agy::data_dir())
}

fn sync_dir(db: &Database, root: &Path) -> Result<SessionSyncResult, AppError> {
    let files = agy::transcripts(root)?;
    let mut result = SessionSyncResult::default();
    if files.is_empty() {
        return Ok(result);
    }
    let cursors = load_sync_cursors(db)?;
    for (session, path) in files {
        let key = format!("agy:{}", path.display());
        result.files_scanned += 1;
        match sync_file(db, root, &session, &path, &key, cursors.get(&key)) {
            Ok((imported, skipped)) => {
                result.imported += imported;
                result.skipped += skipped;
            }
            Err(error) => result
                .errors
                .push(format!("Antigravity {session}: {error}")),
        }
    }
    Ok(result)
}

fn sync_file(
    db: &Database,
    root: &Path,
    session: &str,
    path: &Path,
    key: &str,
    cursor: Option<&SyncCursor>,
) -> Result<(u32, u32), AppError> {
    let meta = path.metadata().map_err(|e| AppError::io(path, e))?;
    let modified = metadata_modified_nanos(&meta);
    let length = meta.len() as i64;
    if cursor.is_some_and(|c| c.last_modified == modified && c.last_byte_offset == Some(length)) {
        return Ok((0, 0));
    }

    let steps = agy::read_steps(root, path)?;
    let mut conn = lock_conn!(db.conn);
    let tx = conn.transaction()?;
    let mut prices = HashMap::new();
    let (mut imported, mut skipped) = (0, 0);
    for (index, step) in steps {
        if step.kind != "PLANNER_RESPONSE" || step.status.as_deref() != Some("DONE") {
            continue;
        }
        // agy reports fresh input, and output already includes thinking tokens.
        let usage = TokenUsage {
            input_tokens: step.input_tokens.unwrap_or_default(),
            output_tokens: step.output_tokens.unwrap_or_default(),
            cache_read_tokens: step.cache_read_tokens.unwrap_or_default(),
            cache_creation_tokens: step.cache_write_tokens.unwrap_or_default(),
            ..Default::default()
        };
        if usage.input_tokens == 0
            && usage.output_tokens == 0
            && usage.cache_read_tokens == 0
            && usage.cache_creation_tokens == 0
        {
            continue;
        }
        let model = step.model.as_deref().unwrap_or("unknown");
        let pricing = prices
            .entry(model.to_owned())
            .or_insert_with(|| find_model_pricing(&tx, model));
        let costs = pricing
            .as_ref()
            .map(|p| {
                let cost = CostCalculator::calculate_for_app("agy", &usage, p, Decimal::ONE);
                [
                    cost.input_cost,
                    cost.output_cost,
                    cost.cache_read_cost,
                    cost.cache_creation_cost,
                    cost.total_cost,
                ]
            })
            .unwrap_or_default()
            .map(|cost| cost.to_string());
        let id = format!("agy:{session}:{index}");
        let first_import = tx.execute(
            "INSERT OR IGNORE INTO session_usage_dedup (data_source, request_id, semantic_id, has_entry_id)
             VALUES ('agy_session', ?1, ?1, 1)",
            [&id],
        )? != 0;

        // Correct a rewritten step only while its detail row exists. Once rolled up,
        // the durable dedup row prevents adding its tokens to history a second time.
        let changed = tx.prepare_cached(
            "INSERT INTO proxy_request_logs (
                request_id, provider_id, app_type, model, request_model, session_id, created_at,
                input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
                input_cost_usd, output_cost_usd, cache_read_cost_usd, cache_creation_cost_usd,
                total_cost_usd, input_token_semantics, latency_ms, status_code, is_streaming,
                provider_type, data_source)
             SELECT ?1, '_agy_session', 'agy', ?2, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
                    ?9, ?10, ?11, ?12, ?13, ?14, 0, 200, 1, 'agy_session', 'agy_session'
             WHERE ?15 OR EXISTS (SELECT 1 FROM proxy_request_logs WHERE request_id = ?1)
             ON CONFLICT(request_id) DO UPDATE SET
                model=excluded.model, request_model=excluded.request_model, created_at=excluded.created_at,
                input_tokens=excluded.input_tokens, output_tokens=excluded.output_tokens,
                cache_read_tokens=excluded.cache_read_tokens, cache_creation_tokens=excluded.cache_creation_tokens,
                input_cost_usd=excluded.input_cost_usd, output_cost_usd=excluded.output_cost_usd,
                cache_read_cost_usd=excluded.cache_read_cost_usd, cache_creation_cost_usd=excluded.cache_creation_cost_usd,
                total_cost_usd=excluded.total_cost_usd
             WHERE (model, created_at, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens)
                != (excluded.model, excluded.created_at, excluded.input_tokens, excluded.output_tokens,
                    excluded.cache_read_tokens, excluded.cache_creation_tokens)",
        )?
        .execute(params![
            id,
            model,
            session,
            step.timestamp().unwrap_or_default() / 1000,
            usage.input_tokens,
            usage.output_tokens,
            usage.cache_read_tokens,
            usage.cache_creation_tokens,
            costs[0],
            costs[1],
            costs[2],
            costs[3],
            costs[4],
            INPUT_TOKEN_SEMANTICS_FRESH,
            first_import,
        ])?;
        imported += changed as u32;
        skipped += u32::from(changed == 0);
    }
    tx.execute(
        "INSERT INTO session_log_sync (file_path, last_modified, last_byte_offset, last_synced_at)
         VALUES (?1, ?2, ?3, unixepoch()) ON CONFLICT(file_path) DO UPDATE SET
         last_modified=excluded.last_modified, last_byte_offset=excluded.last_byte_offset, last_synced_at=excluded.last_synced_at",
        params![key, modified, length],
    )?;
    tx.commit()?;
    Ok((imported, skipped))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;
    use std::io::Write;

    #[test]
    fn rewritten_steps_are_counted_once_and_pruned_steps_stay_pruned() {
        let temp = tempfile::tempdir().unwrap();
        let logs = temp.path().join("brain/session-1/.system_generated/logs");
        fs::create_dir_all(&logs).unwrap();
        let mut file = fs::File::create(logs.join("transcript_full.jsonl")).unwrap();
        let db = Database::memory().unwrap();
        let mut step = json!({"step_index": 3, "type": "PLANNER_RESPONSE", "status": "RUNNING",
            "created_at": "2026-11-25T03:59:22Z", "input_tokens": 8, "output_tokens": 4,
            "cache_read_tokens": 6, "cache_write_tokens": 2, "reasoning_tokens": 3});
        writeln!(file, "{step}").unwrap();
        assert_eq!(sync_dir(&db, temp.path()).unwrap().imported, 0);
        step["status"] = json!("DONE");
        writeln!(file, "{step}").unwrap();
        assert_eq!(sync_dir(&db, temp.path()).unwrap().imported, 1);
        assert_eq!(sync_dir(&db, temp.path()).unwrap().imported, 0);

        step["output_tokens"] = json!(7);
        writeln!(file, "{step}").unwrap();
        assert_eq!(sync_dir(&db, temp.path()).unwrap().imported, 1);
        {
            let conn = db.conn.lock().unwrap();
            let totals: [i64; 5] = conn.query_row(
                "SELECT COUNT(*), SUM(input_tokens), SUM(output_tokens), SUM(cache_read_tokens),
                        SUM(cache_creation_tokens) FROM proxy_request_logs WHERE app_type='agy'",
                [],
                |r| Ok([r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?]),
            ).unwrap();
            assert_eq!(totals, [1, 8, 7, 6, 2]);
            conn.execute("DELETE FROM proxy_request_logs", []).unwrap();
        }
        writeln!(file, "{step}").unwrap();
        assert_eq!(sync_dir(&db, temp.path()).unwrap().imported, 0);
        let conn = db.conn.lock().unwrap();
        let remaining: i64 = conn
            .query_row("SELECT COUNT(*) FROM proxy_request_logs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(remaining, 0);
    }
}
