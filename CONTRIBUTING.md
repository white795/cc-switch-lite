# Contributing to CC Switch Lite

> [中文版本](#贡献指南)

Thank you for your interest in contributing to CC Switch Lite! Please read our [Code of Conduct](./CODE_OF_CONDUCT.md) before participating.

## How to Contribute

There are many ways to contribute:

- **Report bugs** — Found something broken? [Open a bug report](https://github.com/white795/cc-switch-lite/issues/new?template=bug_report.yml).
- **Suggest features** — Have an idea? [Submit a feature request](https://github.com/white795/cc-switch-lite/issues/new?template=feature_request.yml).
- **Improve docs** — Spot a typo or missing info? [Report a doc issue](https://github.com/white795/cc-switch-lite/issues/new?template=doc_issue.yml).
- **Contribute code** — Fix bugs or implement features via pull requests.
- **Translate** — Help us improve English, Simplified Chinese, Traditional Chinese, and Japanese translations.

> **Security vulnerabilities**: Please do NOT use public issues. See our [Security Policy](./SECURITY.md) instead.

## Development Setup

### Prerequisites

- Node.js 22 and the pnpm version pinned in `package.json`
- Rust 1.95 and Cargo (see `rust-toolchain.toml`)
- [Tauri 2.0 prerequisites](https://v2.tauri.app/start/prerequisites/)

> **pnpm version**: CI installs the version pinned in `package.json` using `pnpm/action-setup`. Use the same version locally and install dependencies with `--frozen-lockfile`.

### Quick Start

```bash
# Install dependencies
pnpm install --frozen-lockfile

# Start development server with hot reload
pnpm dev
```

### Useful Commands

| Command | Description |
|---------|-------------|
| `pnpm dev` | Start dev server (hot reload) |
| `pnpm build` | Production build |
| `pnpm typecheck` | TypeScript type checking |
| `pnpm test:unit` | Run unit tests |
| `pnpm format` | Format code (Prettier) |
| `pnpm format:check` | Check code formatting |

For Rust backend, set `CC_SWITCH_TEST_HOME` to a temporary directory before running tests:

```bash
cd src-tauri
cargo fmt        # Format Rust code
cargo clippy --locked -- -D warnings
cargo test --locked --features test-hooks -- --test-threads=1
```

## Code Style

- **Frontend**: Prettier for formatting and strict TypeScript (`pnpm typecheck`)
- **Backend**: `cargo fmt` for formatting, `cargo clippy` for linting
- **Tauri 2.0**: Keep the Rust command names and TypeScript argument contracts consistent

Run all checks before submitting:

```bash
pnpm typecheck && pnpm format:check && pnpm test:unit
cd src-tauri && cargo fmt --check && cargo clippy --locked -- -D warnings && cargo test --locked --features test-hooks -- --test-threads=1
```

## Pull Request Guidelines

Target the `lite` branch in `white795/cc-switch-lite`. Release preparation and platform packaging are described in [README.md](README.md#release-workflow).

1. **Open an issue first** for new features — PRs for features that are not a good fit may be closed.
2. **Fork and branch** — Create a feature branch from `lite` (e.g., `feat/my-feature` or `fix/issue-123`).
3. **Keep PRs focused** — One feature or fix per PR. Avoid unrelated changes.
4. **Follow the PR template** — Fill in the summary, related issue, and checklist.

### PR Checklist

- [ ] `pnpm typecheck` passes
- [ ] `pnpm format:check` passes
- [ ] `cargo clippy` passes (if Rust code changed)
- [ ] Updated i18n files if user-facing text changed

### Commit Convention

We use [Conventional Commits](https://www.conventionalcommits.org/):

```
feat(provider): add support for new provider
fix(tray): resolve menu not updating after switch
docs(readme): update installation instructions
ci: add format check workflow
chore(deps): update dependencies
```

## AI-Assisted Contributions

We welcome AI-assisted contributions, but **the responsibility stays with you**. AI tools lower the cost of writing code — they do not lower the cost of reviewing it. Maintainers are not obligated to clean up AI-generated output.

By submitting a PR, you agree to the following:

1. **You have read and understood your code.** You must be able to explain any line in your PR. If you cannot, it is not ready for review.
2. **You have tested it yourself.** Every change must be verified locally — not just "it looks right." Do not submit code for platforms or features you cannot test.
3. **PRs must be small and focused.** One issue, one PR. Large, sprawling, multi-topic PRs will be closed.
4. **Open an issue first.** Drive-by PRs with no prior discussion — especially AI-generated ones — may be closed without review.
5. **Maintainers may close without explanation.** PRs that appear to be unreviewed AI output — hallucinated fixes, unnecessary refactors, bulk changes with no context — may be closed at the maintainer's discretion.

**In short**: AI is a tool, not a substitute for understanding. Use it to help you contribute better, not to shift work onto maintainers.

## Internationalization (i18n)

CC Switch Lite supports four locale files. When modifying user-facing text:

1. Update **all four** locale files:
   - `src/i18n/locales/en.json`
   - `src/i18n/locales/zh.json`
   - `src/i18n/locales/zh-TW.json`
   - `src/i18n/locales/ja.json`
2. Use the `t()` function from i18next for all UI text.
3. Never hardcode user-facing strings.

## Questions?

- [Open a question](https://github.com/white795/cc-switch-lite/issues/new?template=question.yml)
- [Issue discussions](https://github.com/white795/cc-switch-lite/issues)

---

# 贡献指南

> [English Version](#contributing-to-cc-switch-lite)

感谢你对 CC Switch Lite 的贡献兴趣！参与之前请阅读我们的[行为准则](./CODE_OF_CONDUCT.md)。

## 如何贡献

你可以通过多种方式参与贡献：

- **报告 Bug** — 发现问题？[提交 Bug 报告](https://github.com/white795/cc-switch-lite/issues/new?template=bug_report.yml)。
- **建议功能** — 有想法？[提交功能请求](https://github.com/white795/cc-switch-lite/issues/new?template=feature_request.yml)。
- **改进文档** — 发现错误或缺失？[报告文档问题](https://github.com/white795/cc-switch-lite/issues/new?template=doc_issue.yml)。
- **贡献代码** — 通过 Pull Request 修复 Bug 或实现新功能。
- **翻译** — 帮助改进英文、简体中文、繁体中文和日文的翻译。

> **安全漏洞**：请不要使用公开 Issue 报告。请参阅我们的[安全策略](./SECURITY.md)。

## 开发环境搭建

### 前提条件

- Node.js 22 和 `package.json` 固定的 pnpm 版本
- Rust 1.95 和 Cargo（见 `rust-toolchain.toml`）
- [Tauri 2.0 开发环境](https://v2.tauri.app/start/prerequisites/)

> **pnpm 版本**：CI 通过 `pnpm/action-setup` 安装 `package.json` 指定的版本。本地使用相同版本，并通过 `--frozen-lockfile` 安装依赖。

### 快速开始

```bash
# 安装依赖
pnpm install --frozen-lockfile

# 启动开发服务器（热重载）
pnpm dev
```

### 常用命令

| 命令 | 说明 |
|------|------|
| `pnpm dev` | 启动开发服务器（热重载） |
| `pnpm build` | 构建生产版本 |
| `pnpm typecheck` | TypeScript 类型检查 |
| `pnpm test:unit` | 运行单元测试 |
| `pnpm format` | 格式化代码（Prettier） |
| `pnpm format:check` | 检查代码格式 |

Rust 后端命令（运行测试前，将 `CC_SWITCH_TEST_HOME` 设置为临时目录）：

```bash
cd src-tauri
cargo fmt        # 格式化 Rust 代码
cargo clippy --locked -- -D warnings
cargo test --locked --features test-hooks -- --test-threads=1
```

## 代码规范

- **前端**：使用 Prettier 格式化和严格 TypeScript（`pnpm typecheck`）
- **后端**：使用 `cargo fmt` 格式化、`cargo clippy` 检查
- **Tauri 2.0**：保持 Rust 命令名与 TypeScript 参数契约一致

提交前运行所有检查：

```bash
pnpm typecheck && pnpm format:check && pnpm test:unit
cd src-tauri && cargo fmt --check && cargo clippy --locked -- -D warnings && cargo test --locked --features test-hooks -- --test-threads=1
```

## Pull Request 指南

PR 目标为 `white795/cc-switch-lite` 的 `lite` 分支。版本管理和平台打包流程见 [README_ZH.md](README_ZH.md#发布流程)。

1. **先开 Issue 讨论** — 新功能请先开 Issue，不适合项目方向的 PR 可能会被关闭。
2. **Fork 并创建分支** — 从 `lite` 创建功能分支（如 `feat/my-feature` 或 `fix/issue-123`）。
3. **保持 PR 专注** — 每个 PR 只做一件事，避免无关改动。
4. **遵循 PR 模板** — 填写概述、关联 Issue 和检查清单。

### PR 检查清单

- [ ] `pnpm typecheck` 通过
- [ ] `pnpm format:check` 通过
- [ ] `cargo clippy` 通过（如修改了 Rust 代码）
- [ ] 如修改了用户可见文本，已更新国际化文件

### 提交信息规范

我们使用 [Conventional Commits](https://www.conventionalcommits.org/)：

```
feat(provider): add support for new provider
fix(tray): resolve menu not updating after switch
docs(readme): update installation instructions
ci: add format check workflow
chore(deps): update dependencies
```

## AI 辅助贡献

我们欢迎 AI 辅助的贡献，但**责任始终在你身上**。AI 工具降低了写代码的成本，但并没有降低 review 的成本。维护者没有义务替你清理 AI 的产出。

提交 PR 即表示你同意以下规则：

1. **你已阅读并理解了你的代码。** 你必须能解释 PR 中的每一行。如果做不到，说明还没准备好提交 review。
2. **你已亲自测试过。** 每个改动都必须在本地验证——而不是"看起来对"。不要提交你自己无法测试的平台或功能的代码。
3. **PR 必须小而聚焦。** 一个 Issue 对应一个 PR。大而散、跨多个主题的 PR 会被直接关闭。
4. **先开 Issue 讨论。** 没有事先讨论的"路过式 PR"——尤其是 AI 生成的——可能会被直接关闭。
5. **维护者可以直接关闭。** 看起来是未经审阅的 AI 产出的 PR——虚构的修复、不必要的重构、缺乏上下文的批量改动——维护者可自行决定关闭。

**一句话总结**：AI 是工具，不是理解力的替代品。用它来帮助你更好地贡献，而不是把工作转移给维护者。

## 国际化（i18n）

CC Switch Lite 维护四份语言文件。修改用户可见文本时：

1. **同时更新四个**语言文件：
   - `src/i18n/locales/en.json`
   - `src/i18n/locales/zh.json`
   - `src/i18n/locales/zh-TW.json`
   - `src/i18n/locales/ja.json`
2. 所有 UI 文本使用 i18next 的 `t()` 函数。
3. 不要硬编码用户可见的字符串。

## 有疑问？

- [提问](https://github.com/white795/cc-switch-lite/issues/new?template=question.yml)
- [Issue 讨论](https://github.com/white795/cc-switch-lite/issues)
