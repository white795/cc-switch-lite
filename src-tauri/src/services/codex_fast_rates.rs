//! Codex Fast affects estimated session cost, never token counts or base prices.
//! https://learn.chatgpt.com/docs/pricing?codex-pricing-speed=fast
use super::session_performance::CodexServiceTier;
use crate::{database::to_json_string, error::AppError};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, time::Duration};

const BUNDLED: &str = include_str!("../../codex-fast-rates.json");
const URL: &str = "https://raw.githubusercontent.com/white795/cc-switch-lite/lite/src-tauri/codex-fast-rates.json";
const MAX_BYTES: usize = 64 * 1024;

pub(super) type Rates = BTreeMap<String, Decimal>;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Catalog {
    version: u32,
    revision: u32,
    multipliers: Rates,
}

pub(super) fn validate_rates(rates: &Rates) -> Result<(), AppError> {
    if rates.len() > 256 {
        return Err(AppError::Config("Too many Codex Fast rates".into()));
    }
    for (key, value) in rates {
        let model = key.strip_suffix("-*").unwrap_or(key);
        if model.is_empty()
            || model.len() > 100
            || model == "codex-auto-review"
            || !model
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || b"._-".contains(&c))
            || !(Decimal::ONE..=Decimal::TEN).contains(value)
            || value.normalize().scale() > 3
        {
            return Err(AppError::Config(format!(
                "Invalid Codex Fast rate for {key}"
            )));
        }
    }
    Ok(())
}

impl Catalog {
    fn parse(bytes: &[u8]) -> Result<Self, AppError> {
        let catalog: Self = serde_json::from_slice(bytes)
            .map_err(|e| AppError::Config(format!("Invalid Codex Fast catalog: {e}")))?;
        if catalog.version != 1 || catalog.revision == 0 || catalog.multipliers.is_empty() {
            return Err(AppError::Config(
                "Unsupported or empty Codex Fast catalog".into(),
            ));
        }
        validate_rates(&catalog.multipliers)?;
        Ok(catalog)
    }
}

/// Called only by the explicit sync command, before acquiring either local lock.
pub(crate) async fn download() -> Result<Catalog, AppError> {
    let network_error = |e: reqwest::Error| AppError::Message(e.to_string());
    let mut response = crate::http_client::get()
        .get(URL)
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(network_error)?
        .error_for_status()
        .map_err(network_error)?;
    if response.url().as_str() != URL || response.status() != reqwest::StatusCode::OK {
        return Err(AppError::Message(
            "Unexpected Codex Fast catalog response".into(),
        ));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        if bytes.len() + chunk.len() > MAX_BYTES {
            return Err(AppError::Message(
                "Codex Fast catalog exceeds 64 KiB".into(),
            ));
        }
        bytes.extend_from_slice(&chunk);
    }
    Catalog::parse(&bytes)
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(super) struct Snapshot {
    catalog: Catalog,
    overrides: Rates,
}

fn lookup(rates: &Rates, model: &str) -> Option<Decimal> {
    if rates.is_empty() || model.len() > 128 {
        return None;
    }
    if let Some(value) = rates.get(model) {
        return Some(*value);
    }
    // Wildcards only match a complete hyphen-delimited suffix (5.5-* never matches 5.50).
    let mut prefix = model;
    while let Some((parent, _)) = prefix.rsplit_once('-') {
        if let Some(value) = rates.get(&format!("{parent}-*")) {
            return Some(*value);
        }
        prefix = parent;
    }
    None
}

impl Snapshot {
    pub(super) fn bundled() -> Result<Self, AppError> {
        Ok(Self {
            catalog: Catalog::parse(BUNDLED.as_bytes())?,
            overrides: Rates::new(),
        })
    }

    pub(super) fn revision(&self) -> u32 {
        self.catalog.revision
    }

    fn cached(conn: &Connection) -> Result<Option<Self>, AppError> {
        let raw: Option<String> = conn
            .query_row(
                "SELECT snapshot FROM codex_fast_rates WHERE id = 1",
                [],
                |row| row.get(0),
            )
            .optional()?;
        raw.map(|json| serde_json::from_str(&json).map_err(|e| AppError::Database(e.to_string())))
            .transpose()
    }

    pub(super) fn load(conn: &Connection) -> Result<Self, AppError> {
        match Self::cached(conn)? {
            Some(rates) => Ok(rates),
            None => Self::bundled(),
        }
    }

    pub(super) fn multiplier(
        &self,
        model: &str,
        tier: Option<CodexServiceTier>,
    ) -> Option<Decimal> {
        if model == "codex-auto-review" {
            return Some(Decimal::ONE);
        }
        match tier? {
            CodexServiceTier::Default => Some(Decimal::ONE),
            CodexServiceTier::Priority => lookup(&self.overrides, model)
                .or_else(|| lookup(&self.catalog.multipliers, model))
                .map(|rate| rate.normalize()),
            CodexServiceTier::Unknown => None,
        }
    }
}

#[derive(Serialize)]
pub(crate) struct SyncResult {
    revision: u32,
    updated: u64,
}

/// One transaction keeps the cached catalog, applied local overrides and history in sync.
pub(super) fn apply(
    tx: &Transaction<'_>,
    overrides: Rates,
    remote: Option<Catalog>,
) -> Result<SyncResult, AppError> {
    let previous = Snapshot::cached(tx)?;
    let mut next = Snapshot::bundled()?;
    if let Some(old) = &previous {
        if old.catalog.revision > next.catalog.revision {
            next.catalog = old.catalog.clone();
        }
    }
    if let Some(remote) = remote {
        if remote.revision < next.catalog.revision
            || (remote.revision == next.catalog.revision && remote != next.catalog)
            || !next
                .catalog
                .multipliers
                .keys()
                .all(|k| remote.multipliers.contains_key(k))
        {
            return Err(AppError::Config(
                "Stale, conflicting or incomplete Codex Fast catalog".into(),
            ));
        }
        next.catalog = remote;
    }
    next.overrides = overrides;
    let revision = next.catalog.revision;
    if previous.as_ref() == Some(&next) {
        return Ok(SyncResult {
            revision,
            updated: 0,
        });
    }
    let updated = match &previous {
        Some(old)
            if old.catalog.multipliers == next.catalog.multipliers
                && old.overrides == next.overrides =>
        {
            0
        }
        _ => reprice(tx, previous.as_ref(), &next)?,
    };
    tx.execute(
        "INSERT OR REPLACE INTO codex_fast_rates (id, snapshot) VALUES (1, ?1)",
        [to_json_string(&next)?],
    )?;
    Ok(SyncResult { revision, updated })
}

// Also covers a new or restored database when the local override file could not be read.
pub(super) fn ensure_initialized(conn: &Connection) -> Result<u64, AppError> {
    if conn.query_row("SELECT EXISTS(SELECT 1 FROM codex_fast_rates)", [], |r| {
        r.get::<_, bool>(0)
    })? {
        return Ok(0);
    }
    let tx = conn.unchecked_transaction()?;
    let result = apply(&tx, Rates::new(), None)?;
    tx.commit()?;
    Ok(result.updated)
}

// Pre-snapshot rollups have no multiplier column. These are the factors used by
// v3.22.1, including its one-time 5.5/5.6 repair. Never use current prices here.
fn legacy_rates(repaired: bool) -> Rates {
    let mut rates = Rates::new();
    for model in ["gpt-6.2-astra", "gpt-6.2-sol"] {
        rates.insert(model.into(), Decimal::from(2));
    }
    for model in [
        "gpt-6.1-sol",
        "gpt-6.1-terra",
        "gpt-6-astra",
        "gpt-6-sol",
        "gpt-6-luna",
    ] {
        rates.insert(model.into(), Decimal::new(25, 1));
    }
    if repaired {
        for model in ["gpt-5.5", "gpt-5.5-*", "gpt-5.6", "gpt-5.6-*"] {
            rates.insert(model.into(), Decimal::new(25, 1));
        }
    }
    rates
}

fn reprice(
    tx: &Transaction<'_>,
    previous: Option<&Snapshot>,
    next: &Snapshot,
) -> Result<u64, AppError> {
    let priority = Some(CodexServiceTier::Priority);
    let invalid_cost = || AppError::Database("Invalid stored Codex Fast cost".into());
    let parse = |raw: &str| raw.parse::<Decimal>().map_err(|_| invalid_cost());
    let mut updated = 0;
    let mut details = tx.prepare(
        "SELECT request_id, model, cost_multiplier, input_cost_usd, output_cost_usd,
                cache_read_cost_usd, cache_creation_cost_usd
         FROM proxy_request_logs WHERE app_type = 'codex' AND data_source = 'codex_session'
            AND service_tier = 'priority' AND model <> 'codex-auto-review'",
    )?;
    let mut changes = Vec::new();
    let mut rows = details.query([])?;
    while let Some(row) = rows.next()? {
        let model: String = row.get(1)?;
        let rate = next.multiplier(&model, priority);
        if previous.and_then(|prior| prior.multiplier(&model, priority)) == rate {
            continue;
        }
        let rate = rate.unwrap_or(Decimal::ONE);
        if parse(&row.get::<_, String>(2)?)? == rate {
            continue;
        }
        let mut base = Decimal::ZERO;
        for column in 3..=6 {
            base = base
                .checked_add(parse(&row.get::<_, String>(column)?)?)
                .ok_or_else(invalid_cost)?;
        }
        changes.push((
            row.get::<_, String>(0)?,
            rate,
            base.checked_mul(rate).ok_or_else(invalid_cost)?,
        ));
    }
    let mut update = tx.prepare("UPDATE proxy_request_logs SET cost_multiplier = ?1, total_cost_usd = ?2 WHERE request_id = ?3")?;
    for (id, rate, total) in changes {
        updated += update.execute(params![rate.to_string(), total.to_string(), id])? as u64;
    }

    let repaired = previous.is_none() && tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM settings WHERE key = 'codex_55_56_fast_costs_v1' AND value = '1')",
        [], |r| r.get::<_, bool>(0))?;
    let legacy = previous.is_none().then(|| legacy_rates(repaired));
    let mut rollups = tx.prepare(
        "SELECT rowid, model, total_cost_usd FROM usage_daily_rollups
         WHERE app_type = 'codex' AND provider_id = '_codex_session'
            AND service_tier = 'priority' AND model <> 'codex-auto-review'",
    )?;
    let mut changes = Vec::new();
    let mut rows = rollups.query([])?;
    while let Some(row) = rows.next()? {
        let model: String = row.get(1)?;
        let old = match previous {
            Some(snapshot) => snapshot
                .multiplier(&model, priority)
                .unwrap_or(Decimal::ONE),
            None => legacy
                .as_ref()
                .and_then(|rates| lookup(rates, &model))
                .unwrap_or(Decimal::ONE),
        };
        let rate = next.multiplier(&model, priority).unwrap_or(Decimal::ONE);
        if old != rate {
            let cost = parse(&row.get::<_, String>(2)?)?;
            let total = cost
                .checked_div(old)
                .and_then(|base| base.checked_mul(rate))
                .ok_or_else(invalid_cost)?;
            changes.push((row.get::<_, i64>(0)?, total));
        }
    }
    let mut update =
        tx.prepare("UPDATE usage_daily_rollups SET total_cost_usd = ?1 WHERE rowid = ?2")?;
    for (id, total) in changes {
        updated += update.execute(params![total.to_string(), id])? as u64;
    }
    Ok(updated)
}

// Historical billing examples must remain reproducible after a JSON-only update.
#[cfg(test)]
pub(super) fn install_reference_rates(conn: &Connection) -> Result<u64, AppError> {
    let mut catalog = Snapshot::bundled()?.catalog;
    catalog.revision += 1;
    catalog.multipliers.extend(legacy_rates(true));
    catalog
        .multipliers
        .insert("gpt-6.3-astra".into(), Decimal::from(2));
    let tx = conn.unchecked_transaction()?;
    let result = apply(&tx, Rates::new(), Some(catalog))?;
    tx.commit()?;
    Ok(result.updated)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::{lock_conn, Database};

    fn install(
        conn: &Connection,
        catalog: Option<Catalog>,
        overrides: Rates,
    ) -> Result<u64, AppError> {
        let tx = conn.unchecked_transaction()?;
        let result = apply(&tx, overrides, catalog)?;
        tx.commit()?;
        Ok(result.updated)
    }

    #[test]
    fn published_catalog_is_compatible_with_revision_one() -> Result<(), AppError> {
        let catalog = Snapshot::bundled()?.catalog;
        let mut initial = legacy_rates(true);
        initial.insert("gpt-6.3-astra".into(), Decimal::from(2));
        assert!(BUNDLED.len() <= MAX_BYTES);
        assert!(initial.keys().all(|k| catalog.multipliers.contains_key(k)));
        if catalog.revision == 1 {
            assert_eq!(
                catalog.multipliers, initial,
                "Bump revision to publish changed rates"
            );
        }
        Ok(())
    }

    #[test]
    fn rejects_invalid_incomplete_and_stale_catalogs_without_losing_cache() -> Result<(), AppError>
    {
        for raw in [
            r#"{"version":1,"revision":2,"multipliers":{}}"#,
            r#"{"version":2,"revision":2,"multipliers":{"gpt-new":2}}"#,
            r#"{"version":1,"revision":2,"multipliers":{"gpt-new":0}}"#,
            r#"{"version":1,"revision":2,"multipliers":{"gpt-new":200}}"#,
            r#"{"version":1,"revision":2,"multipliers":{"*":2}}"#,
            r#"{"version":1,"revision":2,"multipliers":{"codex-auto-review":2}}"#,
            "<html>",
        ] {
            assert!(Catalog::parse(raw.as_bytes()).is_err(), "{raw}");
        }
        let db = Database::memory()?;
        let conn = lock_conn!(db.conn);
        let bundled = Snapshot::bundled()?.catalog;
        let mut next = bundled.clone();
        next.revision += 1;
        next.multipliers.insert("gpt-new".into(), Decimal::from(3));
        install(&conn, Some(next.clone()), Rates::new())?;
        assert!(install(&conn, Some(bundled), Rates::new()).is_err());
        let mut conflict = next.clone();
        conflict
            .multipliers
            .insert("gpt-new".into(), Decimal::from(4));
        assert!(install(&conn, Some(conflict), Rates::new()).is_err());
        let mut partial = next.clone();
        partial.revision += 1;
        partial.multipliers.remove("gpt-new");
        assert!(install(&conn, Some(partial), Rates::new()).is_err());
        // Reloading with no network must keep a newer downloaded catalog.
        assert_eq!(install(&conn, None, Rates::new())?, 0);
        assert_eq!(Snapshot::load(&conn)?.catalog, next);
        Ok(())
    }

    #[test]
    fn reprice_details_and_rollups_once_and_roll_back_on_failure() -> Result<(), AppError> {
        let db = Database::memory()?;
        let conn = lock_conn!(db.conn);
        conn.execute_batch(
            "INSERT INTO settings (key, value) VALUES ('codex_55_56_fast_costs_v1', '1');
             INSERT INTO proxy_request_logs (
                request_id, provider_id, app_type, model, data_source, service_tier, input_tokens,
                input_cost_usd, total_cost_usd, latency_ms, status_code, created_at
             ) VALUES
                ('fast','_codex_session','codex','gpt-6.3-astra','codex_session','priority',9,'4','4',0,200,1),
                ('proxy','p','codex','gpt-6.3-astra','proxy','priority',9,'4','4',0,200,1);
             INSERT INTO usage_daily_rollups (date, app_type, provider_id, model, service_tier,
                     request_count, input_tokens, total_cost_usd) VALUES
                ('2026-12-01','codex','_codex_session','gpt-6.3-astra','priority',2,20,'5'),
                ('2026-12-01','codex','_codex_session','gpt-5.6-sol','priority',2,20,'12.5'),
                ('2026-12-01','codex','_codex_session','gpt-6.2-sol','priority',2,20,'10');"
        )?;
        let costs = || -> rusqlite::Result<(String, String)> {
            conn.query_row(
                "SELECT total_cost_usd,
                (SELECT total_cost_usd FROM usage_daily_rollups WHERE model = 'gpt-6.3-astra')
                FROM proxy_request_logs WHERE request_id = 'fast' AND input_tokens = 9",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
        };
        assert_eq!(install_reference_rates(&conn)?, 2);
        assert_eq!(costs()?, ("8".into(), "10".into()));
        let mut next = Snapshot::load(&conn)?.catalog;
        next.revision += 1;
        next.multipliers
            .insert("gpt-6.3-astra".into(), Decimal::from(3));
        assert_eq!(install(&conn, Some(next.clone()), Rates::new())?, 2);
        assert_eq!(costs()?, ("12".into(), "15".into()));
        let total_changes = || conn.query_row("SELECT total_changes()", [], |r| r.get::<_, i64>(0));
        let writes = total_changes()?;
        assert_eq!(install(&conn, Some(next.clone()), Rates::new())?, 0);
        assert_eq!(total_changes()?, writes);
        let business = Rates::from([("gpt-6.3-astra".into(), Decimal::ONE)]);
        assert_eq!(install(&conn, None, business)?, 2);
        assert_eq!(costs()?, ("4".into(), "5".into()));
        assert_eq!(install(&conn, None, Rates::new())?, 2);
        assert_eq!(costs()?, ("12".into(), "15".into()));
        assert_eq!(
            conn.query_row(
                "SELECT total_cost_usd FROM proxy_request_logs WHERE request_id = 'proxy'",
                [],
                |r| r.get::<_, String>(0)
            )?,
            "4"
        );

        conn.execute_batch(
            "CREATE TRIGGER fail_rate_update BEFORE UPDATE ON usage_daily_rollups
                            BEGIN SELECT RAISE(ABORT, 'interrupted'); END;",
        )?;
        let mut failed = next.clone();
        failed.revision += 1;
        failed
            .multipliers
            .insert("gpt-6.3-astra".into(), Decimal::from(4));
        assert!(install(&conn, Some(failed), Rates::new()).is_err());
        assert_eq!(costs()?, ("12".into(), "15".into()));
        assert_eq!(Snapshot::load(&conn)?.catalog, next);
        Ok(())
    }
}
