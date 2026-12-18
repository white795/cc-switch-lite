# CC Switch Lite

A personal fork of [CC Switch 3.20.4](https://github.com/farion1231/cc-switch), focused on native configuration switching, session history and usage statistics. Development and releases use the `lite` branch.

English | [简体中文](README_ZH.md) | [Changelog](CHANGELOG.md)

[Releases](https://github.com/white795/cc-switch-lite/releases) · [Issues](https://github.com/white795/cc-switch-lite/issues) · [Actions](https://github.com/white795/cc-switch-lite/actions)

## Features

The interface has three modules, with particular attention to Claude Code, Codex, Antigravity CLI (AGY) and Pi:

- **Configuration**: native provider configuration switching with existing login-state protection; MCP, Skills and prompts for supported agents. AGY has a Gemini Official subscription card and native MCP, Skills and prompt integration; its account remains managed by Antigravity.
- **Usage**: session token and cache statistics, request/provider/model summaries, Codex Fast/standard grouping and subscription cost estimates. Timing summaries show first-token medians, throughput and valid sample counts using each agent's available logs. Missing measurements are shown as a dash.
- **Sessions**: search, inspect and resume sessions. Recent sessions load first; Codex and Claude transcripts load incrementally with visible load-more controls. Native timing can be calculated on demand.

Local request routing, protocol conversion, failover, managed account authentication and project switching have been removed. MCP/Skills/prompt enablement still uses CC Switch's management database. AGY session data is read for history and statistics; it is not used as CC Switch's management database.

## Downloads

Download packages from this fork's [Releases](https://github.com/white795/cc-switch-lite/releases):

| Platform                   | Package                                              |
| -------------------------- | ---------------------------------------------------- |
| Windows x64                | `CC-Switch-Lite-v<version>-Windows-x64-Portable.zip` |
| macOS 12+ on Apple Silicon | `CC-Switch-Lite-v<version>-macOS-arm64.dmg`          |

Extract the Windows ZIP to a permanent application directory and run `cc-switch.exe`. Keep `portable.ini` next to the executable: it identifies the portable distribution for the UI and does not relocate the database. The macOS DMG uses ad-hoc signing without Apple notarization; first launch may require approval in Privacy & Security.

Updates are downloaded manually. Exit CC Switch Lite from the tray before replacing an executable. Keep the application outside `src-tauri/target/release` so later builds can replace their output.

## Existing configuration and data

The application retains the existing CC Switch configuration/database location, normally `~/.cc-switch`, including an explicitly configured directory override. Before upgrading, close the application and back up that directory. Preserve its contents when replacing the executable.

Native agent configuration directories can be selected in Settings, including Windows access to WSL paths. Usage and timing depend on the records available in those native session logs; timing samples may cover fewer requests than token/cost totals, particularly after detailed records have been rolled up or source files removed.

### Updating Codex Fast multipliers

In **Usage → Cost Pricing**, click **Sync multipliers from GitHub**. Only this action fetches the [catalog](src-tauri/codex-fast-rates.json). A successful update recalculates Codex Fast details and daily totals without changing token counts or standard costs. Offline or invalid responses leave the last successful revision in place. The bundled catalog works on first launch. Base prices remain separate in the pricing list and models.dev.

To override a rate, add or edit the top-level field `"codexFastMultipliers": { "gpt-6.3-astra": 1 }` in the displayed `model-pricing.json`, keeping the other fields intact. Click **Reload file**. Local values take precedence across all accounts and dates. Remove the entry and reload to restore the catalog rate.

[OpenAI's plan documentation](https://learn.chatgpt.com/docs/pricing?codex-pricing-speed=fast) lists GPT-6.3 Astra Fast at ×2. The ×1 example applies to ChatGPT Business plans billed at the standard rate through December 31, 2026. Cost estimates use a single base price tier.

To publish rates, edit `multipliers` in [`src-tauri/codex-fast-rates.json`](src-tauri/codex-fast-rates.json), increment `revision`, keep `version: 1` and the existing keys, and open a PR against `lite`. Use lowercase model IDs. Exact matches take precedence over trailing `-*` patterns. Rates accept up to three decimal places from 1 to 10. Once merged, compatible clients can fetch the update without a new release.

## Development and local builds

Use Node.js 22, the pnpm version pinned in `package.json`, and the Rust toolchain in `rust-toolchain.toml`, with the platform prerequisites for Tauri 2.

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm format:check
pnpm test:unit
pnpm build:renderer
node scripts/check-release-version.test.mjs
node scripts/check-release-version.mjs
```

For backend checks, set `CC_SWITCH_TEST_HOME` to a temporary directory before running tests:

```bash
cargo fmt --check --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml --features test-hooks -- --test-threads=1
```

On Windows, build the standalone executable:

```powershell
pnpm tauri build --no-bundle -- --locked
```

On macOS, build the Apple Silicon DMG:

```bash
rustup target add aarch64-apple-darwin
APPLE_SIGNING_IDENTITY="-" pnpm tauri build --target aarch64-apple-darwin --bundles dmg -- --locked
```

## Release workflow

1. Open a PR targeting this repository's `lite` branch. Lite CI runs frontend and Windows/macOS backend checks.
2. Keep versions aligned in `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and the `cc-switch` entry in `src-tauri/Cargo.lock`, and update `CHANGELOG.md`.
3. After merging into `lite`, push a matching `v<version>` tag. Lite Packages checks the source and version, builds both packages and creates a **draft Release**.
4. Download and verify both artifacts, then publish the draft manually. Running Lite Packages manually on `lite` produces test artifacts without a Release.

Lite does not publish nightly builds or mirror releases to the upstream R2 service. Re-running an old workflow run uses its original commit; a corrected workflow requires a run from a commit containing the fix.

## Documentation and credits

Use this README and [CHANGELOG.md](CHANGELOG.md) for Lite behavior, and [CONTRIBUTING.md](CONTRIBUTING.md) for contributions. The inherited `docs/` directory and Japanese/German READMEs are upstream references and may describe removed features or different installation methods.

Based on the work of [farion1231/cc-switch](https://github.com/farion1231/cc-switch) and its contributors. Licensed under [MIT](LICENSE); original copyright notices are preserved.
