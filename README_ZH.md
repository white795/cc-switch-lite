# CC Switch Lite

基于 [CC Switch 3.20.4](https://github.com/farion1231/cc-switch) 的个人分支，聚焦原生配置切换、会话历史和使用统计。开发与发布主线为 `lite` 分支。

[English](README.md) | 简体中文 | [更新记录](CHANGELOG.md)

[下载 Release](https://github.com/white795/cc-switch-lite/releases) · [反馈问题](https://github.com/white795/cc-switch-lite/issues) · [GitHub Actions](https://github.com/white795/cc-switch-lite/actions)

## 功能范围

界面分为三个模块，重点适配 Claude Code、Codex、Antigravity CLI（AGY）和 Pi：

- **配置**：原生供应商配置切换，保留已有登录态保护；管理受支持智能体的 MCP、Skills 和提示词。AGY 提供 Gemini Official 订阅标识及原生 MCP、Skills、提示词接入，账号仍由 Antigravity 自身管理。
- **统计**：读取会话 Token、缓存用量，按请求、Provider、模型查看统计；区分 Codex Fast/普通模式并折算套餐成本。性能信息按各智能体的日志能力显示首字中位数、速率及有效样本数，缺少计时显示 `—`。
- **会话**：搜索、查看和恢复会话，优先加载近期记录；Codex、Claude 正文分批加载，提供加载状态与“加载更多”操作，原生性能信息按需计算。

已移除本地请求路由、协议转换、故障转移、托管账号认证和项目切换。MCP、Skills、提示词的管理状态仍使用 CC Switch 数据库；AGY 会话数据用于只读的历史与统计查询，不作为 CC Switch 的管理数据库。

## 下载与使用

从本仓库的 [Releases](https://github.com/white795/cc-switch-lite/releases) 下载：

| 平台                               | 发布包                                               |
| ---------------------------------- | ---------------------------------------------------- |
| Windows x64                        | `CC-Switch-Lite-v<version>-Windows-x64-Portable.zip` |
| macOS 12+、Apple Silicon（M 系列） | `CC-Switch-Lite-v<version>-macOS-arm64.dmg`          |

Windows 解压到固定的应用目录后运行 `cc-switch.exe`。保留同目录的 `portable.ini`：它是界面识别便携版的标记，不会把数据库自动迁移到 EXE 旁边。macOS DMG 使用临时签名，未进行 Apple 公证；首次打开可能需要在“隐私与安全性”中允许。

升级通过手动下载完成。替换 EXE 前先从托盘完全退出应用。日常运行请使用固定目录中的 EXE，避免占用 `src-tauri/target/release` 下的构建输出。

## 现有配置与数据

继续沿用现有 CC Switch 配置和数据库目录，默认是 `~/.cc-switch`，也支持已有的自定义目录。升级前关闭应用并备份该目录；替换程序时保留其中的数据。

智能体原生配置目录可在设置中指定，包括 Windows 下访问 WSL 的路径。用量与计时依赖原生会话日志：缺少计时、明细已转为日汇总或源文件已删除时，性能有效样本数可以少于请求数，不能把缺失值当作零。

### 更新 Codex Fast 倍率

在 **统计 → 成本定价** 中点击 **从 GitHub 同步倍率**。客户端只在点击时请求本仓库的[倍率表](src-tauri/codex-fast-rates.json)。成功后立即重新估算已有 Codex Fast 明细和日汇总，不改变 Token 数和普通模式费用。断网或校验失败时沿用上次成功的版本，首次离线使用内置表。模型单价仍由定价列表和 models.dev 管理。

若套餐有特殊计费规则，可在页面列出的 `model-pricing.json` 顶层添加或修改 `"codexFastMultipliers": { "gpt-6.3-astra": 1 }`，保留其余字段，再点 **重新加载文件**。本地值优先，删除对应项并重新加载即可恢复。覆盖会影响该模型全部已记录的 Fast 会话，不区分账号或日期。

[OpenAI 的套餐说明](https://learn.chatgpt.com/zh-Hans/docs/pricing?codex-pricing-speed=fast)列出 GPT-6.3 Astra 常规 Fast 倍率为 ×2。上面的 ×1 示例适用于截至 2026 年 12 月 31 日按标准费率计费的 ChatGPT Business 用户。费用是估算值，应用目前仅使用一档基础单价。

维护倍率时，修改 [`src-tauri/codex-fast-rates.json`](src-tauri/codex-fast-rates.json) 的 `multipliers`，递增 `revision`，保留 `version: 1` 和原有键，提交 PR 到 `lite`。模型 ID 用小写，精确匹配优先于末尾的 `-*`。倍率范围为 1 到 10，最多三位小数。合并后，已支持同步的客户端可直接获取新表，无需发布安装包。

## 开发与本地构建

使用 Node.js 22、`package.json` 固定的 pnpm 版本和 `rust-toolchain.toml` 指定的 Rust 工具链，并安装当前平台的 Tauri 2 构建环境。

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm format:check
pnpm test:unit
pnpm build:renderer
node scripts/check-release-version.test.mjs
node scripts/check-release-version.mjs
```

后端验证前，将 `CC_SWITCH_TEST_HOME` 设置为临时目录：

```bash
cargo fmt --check --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml --features test-hooks -- --test-threads=1
```

Windows 构建单文件程序：

```powershell
pnpm tauri build --no-bundle -- --locked
```

macOS 构建 Apple Silicon DMG：

```bash
rustup target add aarch64-apple-darwin
APPLE_SIGNING_IDENTITY="-" pnpm tauri build --target aarch64-apple-darwin --bundles dmg -- --locked
```

## 发布流程

1. 向本仓库的 `lite` 分支提交 PR，由 Lite CI 执行前端和 Windows/macOS 后端检查。
2. 同步更新 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 中 `cc-switch` 的版本，并维护 `CHANGELOG.md`。
3. 合并到 `lite` 后推送匹配的 `v<version>` 标签。Lite Packages 检查提交来源和版本，构建两个平台并生成 **Release 草稿**。
4. 下载并验收两个产物后，手动发布草稿。在 `lite` 上手动运行 Lite Packages 只生成测试产物，不创建 Release。

Lite 不发布 nightly 构建，也不向上游 R2 服务同步产物。重新运行旧工作流使用的仍是旧提交；工作流修复后，需要从包含修复的新提交触发构建。

## 文档与致谢

Lite 当前行为以本 README 和 [CHANGELOG.md](CHANGELOG.md) 为准，贡献方式见 [CONTRIBUTING.md](CONTRIBUTING.md)。继承的 `docs/` 目录及日文、德文 README 保留为上游参考，其中可能包含已移除功能或不同的安装方式。

感谢 [farion1231/cc-switch](https://github.com/farion1231/cc-switch) 及所有贡献者。项目采用 [MIT 许可证](LICENSE)，保留原始版权声明。
