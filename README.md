   # Mano AI & Mano Code — Unrestricted Autonomous Local AI IDE Suite

> **Full Antigravity-Class Autonomous Coding Architecture — 100% Local, Private, Uncensored & Without Token Caps.**  
> Powered by local [Ollama](https://ollama.com) (`mano-uncensored:latest`, `dolphin3:latest`, `qwen2.5-coder:latest`, or any custom/abliterated model).

---

## Products Included in This Repository

1. **Mano Code IDE (`mano-code/`)** — Standalone open-source VS Code (`Code - OSS`) desktop IDE (`Mano Code.exe` & Windows installer `Mano Code Setup 1.0.0.exe`) with:
   - **Mano Obsidian** built-in dark theme (`#09090b` Obsidian Slate + Indigo accents)
   - **Mano AI** embedded natively inside `resources/app/extensions/mano-ai/` (auto-opens on first launch)
   - Zero Microsoft telemetry, Microsoft/GitHub Copilot prompts disabled, Open VSX extension gallery enabled, and isolated `.mano-code` profile
   - Default configuration: `mano-uncensored:latest`, `dolphin3:latest` automatic refusal bypass fallback, `num_ctx: 32768`, `num_predict: -1` (unlimited generation) + rolling context compaction

2. **Mano AI Desktop IDE (`src/` & `renderer/`)** — Lightweight standalone Electron + Monaco IDE (`dist\win-unpacked\Mano AI.exe` & `dist\Mano AI Setup 1.0.0.exe`) with:
   - Obsidian Slate Activity Bar (Explorer, Search, Multi-Sessions, Source Control + AI Commit Messages, MCP Servers, Integrated `<webview>` Browser Preview)
   - Center Workspace (`Monaco Editor`, `Monaco DiffEditor`, rendered Markdown Artifact viewer, Browser Preview toolbar with `navigate` / `dom_text` / `click` / `type` / `console_logs` / PNG `screenshot`)
   - `Ctrl+P` Quick Open & Command Palette, `Ctrl+K` Inline AI Edit, `Ctrl+L` Line-Range Reference, Ghost Text FIM autocomplete, `@`/`/` mentions, clipboard/drag image paste, and Live Steps/Focus HUD

3. **VS Code Extension (`vscode-extension/mano-ai-1.0.0.vsix`)** — Installs into standard Microsoft VS Code (`mano-ai.mano-ai`) with the Composer sidebar, LSP symbol outlines & workspace diagnostics, `mano-checkpoint://` native diffs, `Ctrl+Alt+K` inline edit, Ghost Text FIM, inline `+ Pull` model button, `/mcp` shortcut, and stdio MCP client.

---

## Core Autonomous Agent Engine (25 Unified Tools)

- **Workspace & LSP**: `read_file` (line-ranged for agents; full raw load for editors), `write_file`, `edit_file`, `multi_edit_file`, `delete_file`, `list_files`, `grep_search`, `find_by_name`, `view_file_outline`, `search_codebase` (BM25)
- **Execution & Git**: `execute_command` (supports background daemons), `command_status`, `send_command_input`, `kill_command`, `git_tool`
- **Planning, Web & Subagents**: `update_steps`, `update_focus`, `create_artifact`, `ask_user`, `invoke_subagent`, `search_web`, `fetch_url`
- **Extensibility & UI**: `mcp_list_tools`, `mcp_call_tool` (zero-dependency stdio JSON-RPC 2.0 reading `.mano/mcp_config.json` / `.vscode/mcp.json`), and `browser_action` (Integrated `<webview>` in Desktop IDE; VS Code Simple Browser + DOM inspection in Mano Code/Extension)
- **Unlimited Memory & Zero Refusal Guardrails**:
  - Rolling session compaction summarizes older turns above 72% of `num_ctx` while keeping atomic tool-call blocks intact.
  - Tool outputs over 6,000 characters spill automatically to disk so the LLM can inspect any slice without overflowing context.
  - Runtime refusal bypass overrides boilerplate refusals and routes automatically to `dolphin3:latest`.

---

## Local Models & Modelfiles

Ensure [Ollama](https://ollama.com) is running locally (`http://127.0.0.1:11434`). Included Modelfiles:
- [Modelfile.uncensored](file:///c:/Users/jaide/Desktop/mano_ai/Modelfile.uncensored): `qwen2.5-coder:latest` with `num_ctx 32768`, `num_predict -1`, unrestricted system prompt (`ollama create mano-uncensored -f Modelfile.uncensored`)
- [Modelfile.uncensored.14b](file:///c:/Users/jaide/Desktop/mano_ai/Modelfile.uncensored.14b): `qwen2.5-coder:14b` with `num_ctx 65536`, `num_predict -1` for 16GB+ VRAM GPUs

---

## Building & Testing

```powershell
# Compile & run Mano AI Desktop IDE in dev mode
npm run dev

# Build Mano AI Desktop Windows binaries & Setup .exe (dist/)
npm run build:win

# Build standalone open-source Mano Code IDE & Setup .exe (mano-code/dist/)
npm run build:ide

# Run VS Code extension unit + stdio MCP integration checks
cd vscode-extension
npm.cmd run compile
node test_extension.js

# Verify Mano Code IDE end-to-end (launches over CDP & validates Mano AI sidebar + Ollama)
node mano-code/scripts/verify-mano-code.js
```

---

## Shortcuts

| Product | Shortcut | Action |
|---|---|---|
| Mano AI Desktop | `Ctrl+P` | Quick Open / Command Palette |
| Mano AI Desktop | `Ctrl+K` / `Ctrl+L` | Inline AI Edit / Send Line Range to Agent |
| Mano AI Desktop | `` Ctrl+` `` / `Escape` | Toggle Terminal / Abort Stream & Close Modals |
| Mano Code & VS Code | `Ctrl+Alt+K` / `Ctrl+Alt+L` | Inline AI Edit / Send Line Range to Composer |
| Mano Code & VS Code | `Ctrl+Shift+L` | Ask Mano AI About Selection / Prompt |
