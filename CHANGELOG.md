# Change Log — Mano AI

## [2.0.0] - 2026-12-04

### Added — Standalone Open-Source VS Code IDE (`Mano Code`)
- **Custom Open-Source VS Code Fork Packaging (`mano-code/`)**: Rebranded open-source Code-OSS / VSCodium 1.143.17232 runtime (`Mano Code.exe`, `Mano Code Setup 1.0.0.exe`, `bin/mano-code.cmd`, `.mano-code` profile isolation, Open VSX extensions gallery).
- **Action Enforcement & Always-On Internet/Install Loop**: Added `shouldEnforceToolExecution` passive-suggestion interceptor (automatically rejects chat-only suggestions/tutorials and forces direct `write_file`/`edit_file`/`execute_command` execution), moved `search_web` and `fetch_url` into always-available `coreTools` with multi-hop HTTP redirects + DuckDuckGo Lite fallback, added `ManoCode_Workspace` default folder fallback when no workspace is open, and updated system prompts/Modelfiles to auto-install missing packages (`pip`, `npm`, etc.) and fetch live online docs directly.
- **Minimalist Original Icon & Logo (`mano-code/assets/mano-code.ico`, `vscode-extension/media/mano-icon.svg`)**: Mathematical SDF Obsidian dark smiley artwork inspired by `mc.jpg` with zero external/third-party raster assets (unified across Mano Code, Mano AI Desktop, and the VS Code Extension).
- **Mano Obsidian Theme & Built-in Unrestricted Defaults**: Ships the built-in `Mano Obsidian` dark theme, embeds `mano-ai` natively inside `resources/app/extensions/mano-ai/`, disables Copilot Command Center/cloud prompts, adds `/mcp`, Plan/Artifact sidebar cards + "Proceed" actions, quick `+ Pull` model UI, non-polluting uncensored refusal recovery + unlimited `invoke_subagent`, `dolphin3` fallback tool lists, hardened stdio MCP Windows path quoting, Inline/FIM cleaning, duplicate-tool loop guard, and defaults `mano-uncensored:latest`, `dolphin3:latest`, `numPredict: -1`, `numCtx: 32768`, and `npm run build:ide`.

### Added — Desktop IDE (`Mano AI`)
- **Zero-Dependency Stdio MCP Client (`src/mcp.ts`)**: Reads `.mano/mcp_config.json`, `.vscode/mcp.json`, and user config; spawns local stdio JSON-RPC 2.0 servers; adds **MCP Servers** Activity Bar panel (`#abMcp` / `#mcpView`) and agent tools (`mcp_list_tools`, `mcp_call_tool`).
- **Integrated Browser Preview (`<webview>`) + `browser_action` Tool**: Built-in browser toolbar (Back/Forward/Reload/URL/Screenshot/Back-to-Code) supporting `navigate`, `dom_text`, `click`, `type`, `console_logs`, `eval`, and inline PNG `screenshot` cards in chat.
- **Antigravity Parity Suite**: Dynamic Fast/Plan tool router, atomic checkpointing & Diff/Artifact previews, multi-session persistence, BM25 codebase search, FIM inline ghost completions, Git AI commit generation, `Ctrl+P` Quick Open, `Ctrl+K` inline edit, `Ctrl+L` selection reference, rolling context compaction, 6KB log spillover, and non-polluting runtime refusal bypass.
- **Strict TypeScript (`"strict": true`)** enabled across `src/` main & preload targets.

### Added — VS Code Extension (`vscode-extension/mano-ai-1.0.0.vsix`)
- Full Antigravity agent sidebar, 25 tools (including `browser_action`, LSP outlines/diagnostics, and stdio MCP client tools `mcp_list_tools` / `mcp_call_tool`), clickable Plan/Artifact cards with "Proceed", `mano-checkpoint://` virtual diff provider, inline edit command, FIM ghost-text completions, and rolling history compaction.

## [1.0.0] - 2026-11-24

### ✨ Major Features
- **Antigravity Autonomous Self-Testing & Self-Healing Engine**:
  - Automatically executes verification commands (`pytest`, `npm test`, `cargo test`, `python script.py`, etc.) upon writing/editing code.
  - Intercepts syntax errors, tracebacks, non-zero exit codes, and assertion failures.
  - Autonomously diagnoses errors, patches files with `write_file`, and re-tests iteratively until exit code 0.
  - Dedicated **"⚡ Self-Test & Fix"** HUD toggle with live status banners.
- **Intelligent Dual-Mode Tool Calling Engine**:
  - Native tool calling for models with Ollama templates (`qwen2.5-coder`).
  - Automatic prompt-engineered XML/JSON tool calling (`<tool_call>`) for uncensored and community models (`dolphin3:latest`, `mano-uncensored:latest`, `deepseek-r1`).
  - Seamless zero-error auto-recovery if Ollama reports `"does not support tools"`.
- **Live Monaco Editor Model Synchronization**:
  - Files generated or modified by Mano AI instantly update in Monaco in real time, or open in a new tab if not yet open.
- **Futuristic Obsidian Cyber UI Overhaul**:
  - Obsidian glass aesthetics with micro-borders, glowing LEDs, and cyber tabs.
  - Custom Monaco editor theme (`mano-obsidian`).
  - Real-time animated self-healing banners (`info`, `error`, `success`).
- **Full Explorer IDE File Management**:
  - New File, New Folder, and Refresh buttons in Explorer header.
  - Right-click context deletion.
- **Terminal Enhancements**:
  - Windows `cmd.exe` execution engine resolving `&&` statement separator syntax issues in PowerShell 5.1.
  - Enter key execution and ArrowUp / ArrowDown command history cycling.
- **Workspace-Scoped Persistent Chat & Path Hashing**:
  - Full conversation and tool card persistence isolated by workspace directory.
- **Ergonomics, Reliability & Safety Fixes**:
  - Instant mid-stream abort via Stop button or `Esc`, including killing active child process trees and preserving stop state cleanly across tool boundaries.
  - Native tool calling re-enabled for `mano-uncensored:latest`, resilient multi-line JSON/tool parsing, autonomous code-block extraction, and **"⚡ Save to Disk"** buttons.
  - Auto-initialized default workspace fallback (`Documents\ManoAI_Workspace`), custom Obsidian Input/Confirm modals (replacing unsupported `window.prompt()`), non-blocking toast notifications, selectable chat/terminal/code output, `Enter` to send / `Shift+Enter` for newlines, sticky auto-scroll, and vertical terminal resizing.