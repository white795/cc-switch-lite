use std::path::PathBuf;

pub(crate) fn provider_unsupported() -> crate::error::AppError {
    crate::error::AppError::localized(
        "agy.provider_unsupported",
        "AGY 使用原生官方登录，不支持供应商管理",
        "AGY uses native official login; provider management is not supported",
    )
}

pub fn customizations_dir() -> PathBuf {
    crate::config::get_home_dir().join(".gemini").join("config")
}
