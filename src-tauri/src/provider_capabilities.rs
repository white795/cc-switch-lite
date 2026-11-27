//! Codex provider identity and native model-catalog compatibility.

use crate::provider::Provider;
use serde_json::Value as JsonValue;
use toml::Value as TomlValue;

pub(crate) fn requires_managed_account_auth(
    app: &crate::app_config::AppType,
    provider: &Provider,
) -> bool {
    // Legacy unbound Codex Official cards use the CLI's native login even
    // when their metadata still carries the codex_oauth marker.
    let native_codex_login = matches!(app, crate::app_config::AppType::Codex)
        && provider.is_codex_oauth()
        && is_codex_official_provider(provider);
    (provider.uses_managed_account_auth() && !native_codex_login)
        || provider.meta.as_ref().is_some_and(|meta| {
            meta.auth_binding.as_ref().is_some_and(|binding| {
                binding.source == crate::provider::AuthBindingSource::ManagedAccount
            }) || meta.github_account_id.is_some()
        })
}

pub(crate) fn ensure_direct_provider(
    app: &crate::app_config::AppType,
    provider: &Provider,
) -> Result<(), crate::error::AppError> {
    use crate::app_config::AppType;
    use crate::provider::ClaudeDesktopMode;

    if requires_managed_account_auth(app, provider) {
        return Err(crate::error::AppError::localized(
            "provider.managedAuthUnavailable",
            "此配置依赖已移除的认证中心。请使用智能体原生登录或普通 API Key 配置。",
            "This configuration requires the removed authentication center. Use native agent login or an API key configuration.",
        ));
    }

    let full_url = provider.meta.as_ref().and_then(|meta| meta.is_full_url) == Some(true);
    let needs_routing = match app {
        AppType::Claude => {
            full_url
                || provider
                    .meta
                    .as_ref()
                    .and_then(|meta| meta.api_format.as_deref())
                    .is_some_and(|format| format != "anthropic")
        }
        AppType::Codex | AppType::GrokBuild => {
            full_url
                || ((codex_provider_uses_chat_completions(provider)
                    || codex_provider_uses_anthropic(provider))
                    && resolve_codex_catalog_tool_profile(provider)
                        != crate::codex_config::CodexCatalogToolProfile::NativeResponses)
        }
        AppType::ClaudeDesktop => {
            provider
                .meta
                .as_ref()
                .and_then(|meta| meta.claude_desktop_mode.as_ref())
                == Some(&ClaudeDesktopMode::Proxy)
        }
        _ => false,
    };
    if needs_routing {
        return Err(crate::error::AppError::localized(
            "provider.routingUnavailable",
            "此配置依赖已移除的本地路由。请选择与智能体原生协议兼容的配置。",
            "This configuration requires the removed local router. Select a configuration compatible with the agent's native protocol.",
        ));
    }
    ensure_no_legacy_takeover(app, &provider.settings_config)
}

pub(crate) fn ensure_no_legacy_takeover(
    app: &crate::app_config::AppType,
    settings: &JsonValue,
) -> Result<(), crate::error::AppError> {
    use crate::app_config::AppType;
    let taken_over = match app {
        AppType::Claude | AppType::ClaudeDesktop => [
            "ANTHROPIC_AUTH_TOKEN",
            "ANTHROPIC_API_KEY",
            "OPENROUTER_API_KEY",
            "OPENAI_API_KEY",
        ]
        .iter()
        .any(|key| {
            settings
                .get("env")
                .and_then(|env| env.get(key))
                .and_then(JsonValue::as_str)
                == Some("PROXY_MANAGED")
        }),
        AppType::Codex => {
            settings
                .pointer("/auth/OPENAI_API_KEY")
                .and_then(JsonValue::as_str)
                == Some("PROXY_MANAGED")
                || settings
                    .get("config")
                    .and_then(JsonValue::as_str)
                    .is_some_and(|config| {
                        crate::codex_config::extract_codex_experimental_bearer_token(config)
                            .as_deref()
                            == Some("PROXY_MANAGED")
                            || crate::codex_config::codex_config_has_official_proxy_route(config)
                    })
        }
        AppType::Gemini => {
            settings
                .pointer("/env/GEMINI_API_KEY")
                .and_then(JsonValue::as_str)
                == Some("PROXY_MANAGED")
        }
        AppType::GrokBuild => settings
            .get("config")
            .and_then(JsonValue::as_str)
            .is_some_and(|config| {
                crate::grok_config::has_proxy_placeholder(config, "PROXY_MANAGED")
            }),
        _ => false,
    };
    if taken_over {
        return Err(crate::error::AppError::localized(
            "provider.import.live_taken_over",
            "配置仍含旧版路由接管标记。请先在旧版 CC Switch 中关闭接管并恢复配置。",
            "The configuration still contains legacy takeover markers. Restore it by disabling takeover in the previous CC Switch version first.",
        ));
    }
    Ok(())
}

/// Whether this Codex provider's real upstream should be called through
/// OpenAI Chat Completions, even if the local Codex client is talking to CC
/// Switch through the Responses API.
pub fn codex_provider_uses_chat_completions(provider: &Provider) -> bool {
    if let Some(api_format) = provider
        .meta
        .as_ref()
        .and_then(|meta| meta.api_format.as_deref())
        .or_else(|| {
            provider
                .settings_config
                .get("api_format")
                .and_then(|v| v.as_str())
        })
        .or_else(|| {
            provider
                .settings_config
                .get("apiFormat")
                .and_then(|v| v.as_str())
        })
    {
        return is_chat_wire_api(api_format);
    }

    if let Some(wire_api) = provider
        .settings_config
        .get("config")
        .and_then(|v| v.as_str())
        .and_then(extract_codex_wire_api_from_toml)
    {
        return is_chat_wire_api(&wire_api);
    }

    if let Some(base_url) = provider
        .settings_config
        .get("base_url")
        .or_else(|| provider.settings_config.get("baseURL"))
        .and_then(|v| v.as_str())
    {
        return is_chat_completions_url(base_url);
    }

    provider
        .settings_config
        .get("config")
        .and_then(|v| v.as_str())
        .and_then(extract_codex_base_url_from_toml)
        .map(|url| is_chat_completions_url(&url))
        .unwrap_or(false)
}

/// Whether this Codex provider's real upstream speaks the native Anthropic
/// Messages protocol (`/v1/messages`). The local Codex client always talks to CC
/// Switch through the Responses API, so CC Switch bridges Responses ⇄ Anthropic.
///
/// Determined solely from explicit config (apiFormat / wire_api); no base_url
/// guessing — Anthropic gateway addresses vary widely and guessing easily misfires.
pub fn codex_provider_uses_anthropic(provider: &Provider) -> bool {
    if let Some(api_format) = provider
        .meta
        .as_ref()
        .and_then(|meta| meta.api_format.as_deref())
        .or_else(|| {
            provider
                .settings_config
                .get("api_format")
                .and_then(|v| v.as_str())
        })
        .or_else(|| {
            provider
                .settings_config
                .get("apiFormat")
                .and_then(|v| v.as_str())
        })
    {
        return is_anthropic_wire_api(api_format);
    }

    provider
        .settings_config
        .get("config")
        .and_then(|v| v.as_str())
        .and_then(extract_codex_wire_api_from_toml)
        .map(|wire_api| is_anthropic_wire_api(&wire_api))
        .unwrap_or(false)
}

fn has_explicit_codex_third_party_upstream(provider: &Provider) -> bool {
    let non_empty_setting = |key: &str| {
        provider
            .settings_config
            .get(key)
            .and_then(JsonValue::as_str)
            .is_some_and(|value| !value.trim().is_empty())
    };
    let config = provider
        .settings_config
        .get("config")
        .and_then(JsonValue::as_str)
        .map(|text| {
            crate::codex_config::strip_codex_unified_session_bucket(text)
                .unwrap_or_else(|_| text.to_string())
        });
    let config = config.as_deref();

    ["baseUrl", "baseURL", "base_url"]
        .into_iter()
        .any(non_empty_setting)
        || config
            .and_then(crate::codex_config::extract_codex_experimental_bearer_token)
            .is_some()
        || config
            .and_then(crate::codex_config::extract_codex_base_url)
            .is_some()
        || config
            .and_then(|text| text.parse::<TomlValue>().ok())
            .and_then(|doc| {
                doc.get("model_provider")
                    .and_then(TomlValue::as_str)
                    .map(str::trim)
                    .filter(|provider_id| !provider_id.is_empty())
                    .map(str::to_string)
            })
            // Exact match, mirroring upstream: the built-in lookup is
            // case-sensitive, so `OpenAI` routes to a custom table — a
            // third-party upstream, not the official provider.
            .is_some_and(|provider_id| provider_id != "openai")
}

/// Codex Official ChatGPT cards receive authentication from the calling Codex
/// client (`requires_openai_auth = true`). Unbound cards with a stored API key
/// stay on the direct OpenAI API path instead of being sent to the ChatGPT
/// backend. The fixed legacy card keeps its existing behavior.
pub fn is_codex_official_provider(provider: &Provider) -> bool {
    let is_fixed_official_id = provider.id == crate::database::CODEX_OFFICIAL_PROVIDER_ID;
    if is_fixed_official_id && provider.category.as_deref() == Some("official") {
        return true;
    }

    let has_auth_object = provider
        .settings_config
        .get("auth")
        .is_some_and(JsonValue::is_object);
    let has_valid_config_shape = provider
        .settings_config
        .get("config")
        .is_none_or(|config| config.is_null() || config.is_string());
    if !has_auth_object || !has_valid_config_shape {
        return false;
    }

    if has_explicit_codex_third_party_upstream(provider) {
        return false;
    }

    let has_managed_account = provider
        .meta
        .as_ref()
        .and_then(|meta| meta.managed_account_id_for("codex_oauth"))
        .is_some_and(|account_id| !account_id.trim().is_empty());
    if has_managed_account {
        return true;
    }

    let has_stored_api_key = provider
        .settings_config
        .get("auth")
        .and_then(|auth| auth.get("OPENAI_API_KEY"))
        .and_then(JsonValue::as_str)
        .is_some_and(|key| !key.trim().is_empty());
    if has_stored_api_key {
        return false;
    }

    is_fixed_official_id || provider.category.as_deref() == Some("official")
}

/// Vendors whose OFFICIAL Codex integration is a native `/responses` gateway that
/// rejects Codex's freeform custom tools (`apply_patch` with `type: "custom"`,
/// #6944). This is intentionally separate from `CODEX_WEB_SEARCH_REJECT_HOSTS`:
/// web-search compatibility alone must not change a stored Chat provider's
/// protocol or catalog. Matched on
/// host labels via `codex_url_host_matches_any`, never by substring.
const CODEX_NATIVE_RESPONSES_HOSTS: &[&str] = &[
    "bigmodel.cn",
    "z.ai",
    "xiaomimimo.com",
    "minimaxi.com",
    "minimax.cn",
    "minimax.io",
    "longcat.chat",
];

/// Path markers of a listed vendor's OpenAI *Chat Completions* endpoint, which is
/// NOT its Responses endpoint. Zhipu documents three separate base URLs per site
/// (Anthropic `/api/anthropic`, Chat `/api/coding/paas/v4` + pay-as-you-go
/// `/api/paas/v4`, Responses `/api/v1`) and warns that the wrong one cannot use
/// Coding Plan quota. A stored provider still pointing at a Chat path is a
/// pre-2026-09 Chat-route record: it keeps its `ProxyChat` catalog (the proxy
/// route converts it correctly; direct connect fails loudly with the #6944 400
/// until the preset is re-imported) instead of being silently steered onto the
/// wrong endpoint with a native catalog.
const CODEX_NATIVE_RESPONSES_CHAT_PATH_MARKERS: &[&str] = &["/paas/v4"];

/// Whether `base_url` points at a listed vendor's native Responses gateway, so a
/// provider whose stored `apiFormat` predates the preset's switch to
/// `openai_responses` still gets the `NativeResponses` catalog without a re-save.
pub fn is_codex_native_responses_url(base_url: &str) -> bool {
    if !crate::codex_config::codex_url_host_matches_any(base_url, CODEX_NATIVE_RESPONSES_HOSTS) {
        return false;
    }
    if is_chat_completions_url(base_url) {
        return false;
    }
    let lower = base_url.to_ascii_lowercase();
    !CODEX_NATIVE_RESPONSES_CHAT_PATH_MARKERS
        .iter()
        .any(|marker| lower.contains(marker))
}

/// Resolve the model-catalog tool profile for a Codex provider using the SAME
/// Anthropic detection as the proxy router ([`codex_provider_uses_anthropic`]), so the
/// generated catalog never disagrees with the routed transform. A provider whose
/// Anthropic upstream is declared only via settings `apiFormat` or TOML `wire_api`
/// (not `meta.api_format`) would otherwise get a `ProxyChat` catalog and emit the
/// freeform `apply_patch` tool that the Anthropic transform then silently drops.
/// Non-Anthropic providers keep the existing `meta.api_format` classification.
pub fn resolve_codex_catalog_tool_profile(
    provider: &Provider,
) -> crate::codex_config::CodexCatalogToolProfile {
    use crate::codex_config::CodexCatalogToolProfile;
    if is_codex_official_provider(provider) {
        return CodexCatalogToolProfile::NativeResponses;
    }
    // xAI OAuth pins the native Responses profile regardless of editable
    // api_format, mirroring the Claude-side managed-provider invariant.
    if provider.is_xai_oauth() {
        return CodexCatalogToolProfile::NativeResponses;
    }
    if codex_provider_uses_anthropic(provider) {
        return CodexCatalogToolProfile::Anthropic;
    }

    // Defensive fallback for providers saved in SQLite before their preset
    // switched to `openai_responses` (the #6944 reporter reinstalled to no
    // effect precisely because the stale `apiFormat` lives in the DB row): a
    // base_url on a listed vendor's native Responses gateway forces the
    // NativeResponses catalog. Chat-endpoint paths are deliberately excluded —
    // see `CODEX_NATIVE_RESPONSES_CHAT_PATH_MARKERS`.
    if let Some(base_url) = provider
        .settings_config
        .get("config")
        .and_then(|v| v.as_str())
        .and_then(extract_codex_base_url_from_toml)
        .or_else(|| {
            provider
                .settings_config
                .get("base_url")
                .or_else(|| provider.settings_config.get("baseURL"))
                .and_then(|v| v.as_str())
                .map(ToString::to_string)
        })
    {
        if is_codex_native_responses_url(&base_url) {
            return CodexCatalogToolProfile::NativeResponses;
        }
    }

    let api_format = provider
        .meta
        .as_ref()
        .and_then(|m| m.api_format.as_deref())
        .or_else(|| {
            provider
                .settings_config
                .get("api_format")
                .and_then(|v| v.as_str())
        })
        .or_else(|| {
            provider
                .settings_config
                .get("apiFormat")
                .and_then(|v| v.as_str())
        });
    CodexCatalogToolProfile::from_api_format(api_format)
}

fn is_chat_wire_api(value: &str) -> bool {
    matches!(
        value.trim().to_ascii_lowercase().as_str(),
        "chat"
            | "chat_completions"
            | "chat-completions"
            | "openai_chat"
            | "openai-chat"
            | "openai_chat_completions"
    )
}

fn is_anthropic_wire_api(value: &str) -> bool {
    matches!(
        value.trim().to_ascii_lowercase().as_str(),
        "anthropic" | "anthropic_messages" | "anthropic-messages" | "claude" | "messages"
    )
}

fn is_chat_completions_url(value: &str) -> bool {
    value
        .trim_end_matches('/')
        .to_ascii_lowercase()
        .ends_with("/chat/completions")
}

pub(crate) fn extract_codex_wire_api_from_toml(config_text: &str) -> Option<String> {
    let doc = config_text.parse::<TomlValue>().ok()?;

    if let Some(active_provider) = doc.get("model_provider").and_then(|v| v.as_str()) {
        if let Some(wire_api) = doc
            .get("model_providers")
            .and_then(|providers| providers.get(active_provider))
            .and_then(|provider| provider.get("wire_api"))
            .and_then(|v| v.as_str())
        {
            return Some(wire_api.to_string());
        }
    }

    doc.get("wire_api")
        .and_then(|v| v.as_str())
        .map(ToString::to_string)
}

pub(crate) fn extract_codex_base_url_from_toml(config_text: &str) -> Option<String> {
    // Canonical parser lives in codex_config; keep this thin alias so the
    // proxy hot path and the usage-credential resolver share one implementation.
    crate::codex_config::extract_codex_base_url(config_text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn create_provider(config: serde_json::Value) -> Provider {
        Provider {
            id: "test".to_string(),
            name: "Test Codex".to_string(),
            settings_config: config,
            website_url: None,
            category: Some("codex".to_string()),
            created_at: None,
            sort_index: None,
            notes: None,
            meta: None,
            icon: None,
            icon_color: None,
            in_failover_queue: false,
        }
    }

    #[test]
    fn direct_native_login_and_api_keys_remain_supported() {
        use crate::app_config::AppType;
        let mut official = create_provider(json!({"auth": {}, "config": ""}));
        official.category = Some("official".to_string());
        assert!(ensure_direct_provider(&AppType::Codex, &official).is_ok());
        official.meta =
            Some(serde_json::from_value(json!({"providerType": "codex_oauth"})).unwrap());
        assert!(ensure_direct_provider(&AppType::Codex, &official).is_ok());
        assert!(ensure_direct_provider(&AppType::Claude, &official).is_err());
        let codex = create_provider(json!({
            "auth": {"OPENAI_API_KEY": "test-key"},
            "config": "model_provider = \"custom\"\n[model_providers.custom]\nbase_url = \"http://127.0.0.1:8080/v1\"\nwire_api = \"responses\"\n"
        }));
        assert!(ensure_direct_provider(&AppType::Codex, &codex).is_ok());
        let claude = create_provider(json!({"env": {
            "ANTHROPIC_API_KEY": "test-key", "ANTHROPIC_BASE_URL": "https://example.com"
        }}));
        assert!(ensure_direct_provider(&AppType::Claude, &claude).is_ok());
    }

    #[test]
    fn removed_managed_auth_is_rejected_without_changing_stored_settings() {
        use crate::app_config::AppType;
        let mut provider = create_provider(json!({"auth": {}, "config": ""}));
        provider.category = Some("official".to_string());
        provider.meta = Some(
            serde_json::from_value(json!({"providerType": "codex_oauth", "authBinding": {
                "source": "managed_account", "authProvider": "codex_oauth", "accountId": "account-1"
            }}))
            .unwrap(),
        );
        let before = serde_json::to_value(&provider).unwrap();
        assert!(ensure_direct_provider(&AppType::Codex, &provider).is_err());
        assert_eq!(serde_json::to_value(&provider).unwrap(), before);
        provider
            .meta
            .as_mut()
            .unwrap()
            .auth_binding
            .as_mut()
            .unwrap()
            .account_id = None;
        assert!(ensure_direct_provider(&AppType::Codex, &provider).is_err());
    }

    #[test]
    fn removed_protocol_conversion_is_rejected() {
        use crate::app_config::AppType;
        for (app, format) in [
            (AppType::Claude, "openai_chat"),
            (AppType::Codex, "openai_chat"),
            (AppType::Codex, "anthropic"),
        ] {
            let mut provider = create_provider(json!({"auth": {}, "config": ""}));
            provider.meta = Some(serde_json::from_value(json!({"apiFormat": format})).unwrap());
            assert!(
                ensure_direct_provider(&app, &provider).is_err(),
                "{app:?} {format}"
            );
        }
    }

    #[test]
    fn legacy_takeover_markers_are_never_written_as_native_credentials() {
        use crate::app_config::AppType;
        for (app, settings) in [
            (
                AppType::Claude,
                json!({"env": {"ANTHROPIC_AUTH_TOKEN": "PROXY_MANAGED"}}),
            ),
            (
                AppType::Codex,
                json!({"auth": {"OPENAI_API_KEY": "PROXY_MANAGED"}}),
            ),
            (
                AppType::Gemini,
                json!({"env": {"GEMINI_API_KEY": "PROXY_MANAGED"}}),
            ),
        ] {
            assert!(ensure_no_legacy_takeover(&app, &settings).is_err());
        }
    }

    #[test]
    fn official_codex_identity_distinguishes_native_login_from_api_keys() {
        let mut provider = create_provider(json!({
            "auth": {
                "auth_mode": "chatgpt",
                "OPENAI_API_KEY": null,
                "tokens": { "refresh_token": "legacy-live-only-token" }
            },
            "config": ""
        }));
        provider.id = "unbound-official-account".to_string();
        provider.category = Some("official".to_string());
        assert!(is_codex_official_provider(&provider));

        let mut native = provider.clone();
        native.id = crate::database::CODEX_OFFICIAL_PROVIDER_ID.to_string();
        assert!(is_codex_official_provider(&native));

        provider.id = "managed-official-account".to_string();
        provider.meta = Some(crate::provider::ProviderMeta {
            provider_type: Some("codex_oauth".to_string()),
            auth_binding: Some(crate::provider::AuthBinding {
                source: crate::provider::AuthBindingSource::ManagedAccount,
                auth_provider: Some("codex_oauth".to_string()),
                account_id: Some("acct-managed".to_string()),
            }),
            ..Default::default()
        });
        assert!(is_codex_official_provider(&provider));

        let mut official_api_key = create_provider(json!({
            "auth": { "OPENAI_API_KEY": "sk-official" },
            "config": ""
        }));
        official_api_key.category = Some("official".to_string());
        assert!(!is_codex_official_provider(&official_api_key));

        let mut stored_bearer = create_provider(json!({
            "auth": {},
            "config": "experimental_bearer_token = \"sk-legacy\""
        }));
        stored_bearer.category = Some("official".to_string());
        assert!(!is_codex_official_provider(&stored_bearer));

        let mut unmarked_custom = create_provider(json!({
            "auth": {},
            "config": "model_provider = \"custom\"\n[model_providers.custom]\nbase_url = \"https://example.com/v1\""
        }));
        unmarked_custom.category = Some("official".to_string());
        assert!(!is_codex_official_provider(&unmarked_custom));

        let mut category_less_fixed_custom = unmarked_custom.clone();
        category_less_fixed_custom.id = crate::database::CODEX_OFFICIAL_PROVIDER_ID.to_string();
        category_less_fixed_custom.category = None;
        assert!(!is_codex_official_provider(&category_less_fixed_custom));

        let mut category_less_fixed_api_key = official_api_key.clone();
        category_less_fixed_api_key.id = crate::database::CODEX_OFFICIAL_PROVIDER_ID.to_string();
        category_less_fixed_api_key.category = None;
        assert!(!is_codex_official_provider(&category_less_fixed_api_key));

        let mut explicit_openai = create_provider(json!({
            "auth": { "OPENAI_API_KEY": "sk-official" },
            "config": "model_provider = \"openai\""
        }));
        explicit_openai.category = Some("official".to_string());
        assert!(!is_codex_official_provider(&explicit_openai));

        let mut managed_with_null_config = provider.clone();
        managed_with_null_config.category = None;
        managed_with_null_config.settings_config["config"] = JsonValue::Null;
        assert!(is_codex_official_provider(&managed_with_null_config));

        let mut unified_session = create_provider(json!({
            "auth": {},
            "config": crate::codex_config::inject_codex_unified_session_bucket("")
                .expect("inject unified session route")
        }));
        unified_session.category = Some("official".to_string());
        assert!(is_codex_official_provider(&unified_session));

        let mut implicit_custom = create_provider(json!({
            "auth": {},
            "config": "model_provider = \"ollama\""
        }));
        implicit_custom.category = Some("official".to_string());
        assert!(!is_codex_official_provider(&implicit_custom));

        let mut grok_official = create_provider(json!({ "config": "" }));
        grok_official.id = crate::database::GROKBUILD_OFFICIAL_PROVIDER_ID.to_string();
        grok_official.category = Some("official".to_string());
        assert!(!is_codex_official_provider(&grok_official));
    }

    #[test]
    fn test_uses_anthropic_from_settings_api_format() {
        let provider = create_provider(json!({ "apiFormat": "anthropic" }));
        assert!(codex_provider_uses_anthropic(&provider));

        let provider = create_provider(json!({ "api_format": "anthropic_messages" }));
        assert!(codex_provider_uses_anthropic(&provider));
    }

    #[test]
    fn test_uses_anthropic_from_meta_api_format() {
        let mut provider = create_provider(json!({}));
        provider.meta = Some(crate::provider::ProviderMeta {
            api_format: Some("anthropic".to_string()),
            ..Default::default()
        });
        assert!(codex_provider_uses_anthropic(&provider));
    }

    #[test]
    fn test_uses_anthropic_from_toml_wire_api() {
        let provider = create_provider(json!({
            "config": r#"model_provider = "custom"

[model_providers.custom]
wire_api = "anthropic"
"#
        }));
        assert!(codex_provider_uses_anthropic(&provider));
    }

    #[test]
    fn test_anthropic_false_for_chat_and_responses() {
        let chat = create_provider(json!({ "apiFormat": "openai_chat" }));
        assert!(!codex_provider_uses_anthropic(&chat));
        let responses = create_provider(json!({ "apiFormat": "openai_responses" }));
        assert!(!codex_provider_uses_anthropic(&responses));
    }

    #[test]
    fn test_anthropic_and_chat_are_mutually_exclusive() {
        let anth = create_provider(json!({ "apiFormat": "anthropic" }));
        assert!(codex_provider_uses_anthropic(&anth));
        assert!(!codex_provider_uses_chat_completions(&anth));

        let chat = create_provider(json!({ "apiFormat": "openai_chat" }));
        assert!(codex_provider_uses_chat_completions(&chat));
        assert!(!codex_provider_uses_anthropic(&chat));
    }

    #[test]
    fn test_resolve_catalog_profile_matches_router() {
        use crate::codex_config::CodexCatalogToolProfile;

        // Anthropic declared only via TOML wire_api (no meta.api_format) must still
        // resolve to the Anthropic catalog profile — this is the routing/catalog
        // divergence that let apply_patch leak through.
        let toml_anthropic = create_provider(json!({
            "config": r#"model_provider = "custom"

[model_providers.custom]
wire_api = "anthropic"
"#
        }));
        assert_eq!(
            resolve_codex_catalog_tool_profile(&toml_anthropic),
            CodexCatalogToolProfile::Anthropic
        );

        // Anthropic via settings apiFormat.
        let settings_anthropic = create_provider(json!({ "apiFormat": "anthropic" }));
        assert_eq!(
            resolve_codex_catalog_tool_profile(&settings_anthropic),
            CodexCatalogToolProfile::Anthropic
        );

        // Native openai_responses (meta) → NativeResponses; chat → ProxyChat.
        let mut native = create_provider(json!({}));
        native.meta = Some(crate::provider::ProviderMeta {
            api_format: Some("openai_responses".to_string()),
            ..Default::default()
        });
        assert_eq!(
            resolve_codex_catalog_tool_profile(&native),
            CodexCatalogToolProfile::NativeResponses
        );

        let chat = create_provider(json!({ "apiFormat": "openai_chat" }));
        assert_eq!(
            resolve_codex_catalog_tool_profile(&chat),
            CodexCatalogToolProfile::ProxyChat
        );

        // Host fallback (#6944): a DB row saved while the Zhipu preset was still
        // `openai_chat` but whose base_url is the vendor's native Responses
        // gateway (`/api/v1`) resolves to NativeResponses without a re-save —
        // whether the URL lives in the TOML or in settings `baseURL`.
        let legacy_chat_toml = |base_url: &str| {
            create_provider(json!({
                "apiFormat": "openai_chat",
                "config": format!(
                    "model_provider = \"custom\"\n\n[model_providers.custom]\nname = \"zhipu_glm\"\nbase_url = \"{base_url}\"\nwire_api = \"responses\"\n"
                )
            }))
        };
        for base_url in [
            "https://open.bigmodel.cn/api/v1",
            "https://api.z.ai/api/v1",
            "https://Open.BigModel.cn/api/v1/",
        ] {
            assert_eq!(
                resolve_codex_catalog_tool_profile(&legacy_chat_toml(base_url)),
                CodexCatalogToolProfile::NativeResponses,
                "{base_url}"
            );
        }
        let legacy_chat_settings = create_provider(json!({
            "apiFormat": "openai_chat",
            "baseURL": "https://api.z.ai/api/v1"
        }));
        assert_eq!(
            resolve_codex_catalog_tool_profile(&legacy_chat_settings),
            CodexCatalogToolProfile::NativeResponses
        );

        // The vendor's Chat Completions endpoints are NOT its Responses gateway
        // (Zhipu: `/api/coding/paas/v4` Coding Plan, `/api/paas/v4` pay-as-you-go)
        // — a stale row there keeps ProxyChat so it is never steered onto the
        // endpoint Zhipu documents as unable to use Coding Plan quota.
        for base_url in [
            "https://open.bigmodel.cn/api/coding/paas/v4",
            "https://api.z.ai/api/coding/paas/v4",
            "https://open.bigmodel.cn/api/paas/v4",
            "https://open.bigmodel.cn/api/paas/v4/chat/completions",
        ] {
            assert_eq!(
                resolve_codex_catalog_tool_profile(&legacy_chat_toml(base_url)),
                CodexCatalogToolProfile::ProxyChat,
                "{base_url}"
            );
        }

        // Host matching is on DNS labels: `xyz.ai` must not be captured by the
        // 4-char `z.ai` entry (it would lose apply_patch and web_search).
        for base_url in [
            "https://api.xyz.ai/v1",
            "https://viz.ai/v1",
            "https://z.ai.example.com/v1",
        ] {
            assert_eq!(
                resolve_codex_catalog_tool_profile(&legacy_chat_toml(base_url)),
                CodexCatalogToolProfile::ProxyChat,
                "{base_url}"
            );
        }

        // An explicit `openai_responses` on an unlisted host is untouched by the
        // fallback (it only ever widens toward NativeResponses for listed hosts).
        let explicit_native = create_provider(json!({
            "apiFormat": "openai_responses",
            "baseURL": "https://api.xyz.ai/v1"
        }));
        assert_eq!(
            resolve_codex_catalog_tool_profile(&explicit_native),
            CodexCatalogToolProfile::NativeResponses
        );
    }

    #[test]
    fn native_responses_url_guard_matches_gateway_not_chat_paths() {
        for url in [
            "https://open.bigmodel.cn/api/v1",
            "https://api.z.ai/api/v1",
            "https://api.xiaomimimo.com/v1",
            "https://token-plan-cn.xiaomimimo.com/v1",
            "https://api.minimaxi.com/v1",
            "https://api.minimax.cn/v1",
            "https://api.minimax.io/v1",
            "https://api.longcat.chat/openai/v1",
        ] {
            assert!(is_codex_native_responses_url(url), "{url}");
        }
        for url in [
            "https://open.bigmodel.cn/api/coding/paas/v4",
            "https://api.z.ai/api/coding/paas/v4",
            "https://open.bigmodel.cn/api/paas/v4",
            "https://api.minimaxi.com/v1/chat/completions",
            "https://api.minimax.cn/v1/chat/completions",
            "https://api.minimax.cn.example.com/v1",
            "https://api.xyz.ai/v1",
            "https://api.deepseek.com",
            "",
        ] {
            assert!(!is_codex_native_responses_url(url), "{url}");
        }
    }

    #[test]
    fn new_native_presets_respect_explicit_format_without_reclassifying_chat() {
        use crate::codex_config::CodexCatalogToolProfile;

        for base_url in [
            "https://api.stepfun.com/v1",
            "https://api.stepfun.ai/v1",
            "https://api.stepfun.com/step_plan/v1",
            "https://qianfan.baidubce.com/v2",
            "https://maas-coding-api.cn-huabei-1.xf-yun.com/v1",
            "https://tokenhub.tencentmaas.com/plan/v3",
        ] {
            for (api_format, expected) in [
                ("openai_responses", CodexCatalogToolProfile::NativeResponses),
                ("openai_chat", CodexCatalogToolProfile::ProxyChat),
            ] {
                let provider = create_provider(json!({
                    "apiFormat": api_format,
                    "baseURL": base_url,
                }));
                assert_eq!(
                    resolve_codex_catalog_tool_profile(&provider),
                    expected,
                    "{api_format} @ {base_url}",
                );
            }
        }
    }

    #[test]
    fn xai_oauth_pins_native_responses_catalog_profile() {
        let mut provider = create_provider(json!({ "auth": {}, "config": "" }));
        provider.meta = Some(crate::provider::ProviderMeta {
            provider_type: Some("xai_oauth".to_string()),
            // 即使 api_format 被改成 anthropic，catalog 画像也必须钉死原生 Responses
            api_format: Some("anthropic".to_string()),
            ..Default::default()
        });

        assert!(matches!(
            resolve_codex_catalog_tool_profile(&provider),
            crate::codex_config::CodexCatalogToolProfile::NativeResponses
        ));
    }
}
