use crate::database::Database;
use crate::services::provider::switch_lock::SwitchLockManager;
use crate::services::UsageCache;
use std::sync::Arc;

/// 全局应用状态
#[derive(Clone)]
pub struct AppState {
    pub db: Arc<Database>,
    pub(crate) switch_locks: SwitchLockManager,
    pub usage_cache: Arc<UsageCache>,
}

impl AppState {
    /// 创建新的应用状态
    pub fn new(db: Arc<Database>) -> Self {
        Self {
            db,
            switch_locks: SwitchLockManager::new(),
            usage_cache: Arc::new(UsageCache::new()),
        }
    }
}
