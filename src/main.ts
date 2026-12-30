import { app, BrowserWindow, ipcMain, dialog, Menu } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import { exec, execFile, spawn, ChildProcess } from 'child_process';
import * as http from 'http';
import * as https from 'https';
import * as nodeUrl from 'url';
import { McpManager } from './mcp';
import { isCloudModel, listCloudModels, resolveCloudTarget, streamOpenAiChatRequest, chatOnceOpenAiRequest, httpKeepAliveAgent, httpsKeepAliveAgent } from './cloud';

// Ensure child processes do not inherit ELECTRON_RUN_AS_NODE
delete process.env.ELECTRON_RUN_AS_NODE;

let mainWindow: BrowserWindow | null = null;
let mcpManager: McpManager | null = null;

function getMcpManager(): McpManager {
    if (!mcpManager) {
        mcpManager = new McpManager(app.getPath('userData'));
    }
    return mcpManager;
}

function createWindow(): void {
    Menu.setApplicationMenu(null);

    const iconCandidate = path.join(__dirname, '..', 'assets', 'icon.png');
    mainWindow = new BrowserWindow({
        width: 1600,
        height: 1000,
        minWidth: 900,
        minHeight: 600,
        frame: false,
        backgroundColor: '#181818',
        ...(fs.existsSync(iconCandidate) ? { icon: iconCandidate } : {}),
        show: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            webSecurity: false,
            webviewTag: true,
        }
    });

    mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
    mainWindow.once('ready-to-show', () => mainWindow?.show());

    mainWindow.webContents.on('did-finish-load', () => {
        console.log('[MAIN] Window loaded successfully');
    });
    mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
        console.error('[MAIN] Window failed to load:', errorCode, errorDescription);
    });
    mainWindow.webContents.on('console-message', (_event, _level, message, line, sourceId) => {
        console.log(`[RENDERER] ${message} (${sourceId}:${line})`);
    });

    mainWindow.on('maximize', () => mainWindow?.webContents.send('win:state', 'maximized'));
    mainWindow.on('unmaximize', () => mainWindow?.webContents.send('win:state', 'normal'));
    mainWindow.on('resize', () => {
        const isMax = mainWindow?.isMaximized() ?? false;
        mainWindow?.webContents.send('win:state', isMax ? 'maximized' : 'normal');
    });
    mainWindow.on('closed', () => { mainWindow = null; });
}

// ── Shared Helpers ────────────────────────────────────────────────────────────
const SKIP_DIRS = new Set(['node_modules', '.git', 'out', 'dist', '__pycache__', '.next', '.nuxt', 'build', 'coverage', '.venv', 'venv']);

function getSafeKey(rawInput: string): string {
    let raw = (rawInput || '__global__').trim();
    if (raw !== '__global__') {
        try {
            raw = path.resolve(raw).toLowerCase().replace(/\\/g, '/').replace(/\/+$/, '');
        } catch {
            raw = raw.toLowerCase().replace(/\\/g, '/').replace(/\/+$/, '');
        }
    }
    return Buffer.from(raw).toString('base64url');
}

function ollamaJsonRequest(
    baseUrl: string,
    endpointPath: string,
    method: 'GET' | 'POST',
    payloadObj?: any,
    timeoutMs = 15000
): Promise<any> {
    return new Promise((resolve) => {
        try {
            const parsed = new nodeUrl.URL(endpointPath, baseUrl);
            const lib = parsed.protocol === 'https:' ? https : http;
            const bodyStr = payloadObj != null ? JSON.stringify(payloadObj) : '';
            const headers: Record<string, string | number> = {};
            if (payloadObj != null) {
                headers['Content-Type'] = 'application/json';
                headers['Content-Length'] = Buffer.byteLength(bodyStr);
            }
            const req = lib.request(
                {
                    hostname: parsed.hostname,
                    port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
                    path: parsed.pathname + parsed.search,
                    method,
                    agent: parsed.protocol === 'https:' ? httpsKeepAliveAgent : httpKeepAliveAgent,
                    headers
                },
                (res) => {
                    let data = '';
                    res.on('data', (chunk: Buffer) => { data += chunk.toString(); });
                    res.on('end', () => {
                        try {
                            resolve(JSON.parse(data));
                        } catch {
                            resolve(res.statusCode && res.statusCode >= 400 ? { error: `HTTP ${res.statusCode}: ${data.slice(0, 200)}` } : { raw: data });
                        }
                    });
                }
            );
            req.on('error', (e: Error) => resolve({ error: e.message }));
            req.setTimeout(timeoutMs, () => { req.destroy(); resolve({ error: 'Request timed out' }); });
            if (payloadObj != null) req.write(bodyStr);
            req.end();
        } catch (e: any) {
            resolve({ error: e.message });
        }
    });
}

// ── Window Controls ───────────────────────────────────────────────────────────
ipcMain.handle('win:minimize', () => mainWindow?.minimize());
ipcMain.handle('win:maximize', () => {
    if (mainWindow?.isMaximized()) mainWindow.unmaximize();
    else mainWindow?.maximize();
});
ipcMain.handle('win:close', () => mainWindow?.close());

// ── Dialog & Workspace ────────────────────────────────────────────────────────
ipcMain.handle('dialog:openFolder', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openDirectory'],
        title: 'Open Workspace Folder'
    });
    return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('app:ensureDefaultWorkspace', async () => {
    try {
        const docsDir = app.getPath('documents');
        const defaultDir = path.join(docsDir, 'ManoAI_Workspace');
        fs.mkdirSync(defaultDir, { recursive: true });
        return { path: defaultDir };
    } catch {
        try {
            const fallbackDir = path.join(app.getPath('home'), 'ManoAI_Workspace');
            fs.mkdirSync(fallbackDir, { recursive: true });
            return { path: fallbackDir };
        } catch (err: any) {
            return { error: err.message };
        }
    }
});

// ── File System ───────────────────────────────────────────────────────────────
ipcMain.handle('fs:readDir', async (_, dirPath: string) => {
    try {
        const entries = fs.readdirSync(dirPath, { withFileTypes: true });
        return {
            entries: entries
                .filter(e => !SKIP_DIRS.has(e.name) && e.name !== '.git')
                .map(e => ({
                    name: e.name,
                    isDir: e.isDirectory(),
                    path: path.join(dirPath, e.name)
                }))
                .sort((a, b) => {
                    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
                    return a.name.localeCompare(b.name);
                })
        };
    } catch (e: any) {
        return { error: e.message };
    }
});

// Full read by default (for Monaco editor & edit_file); pass opts.agentMode=true for line-numbered/capped agent reads.
ipcMain.handle('fs:readFile', async (_, filePath: string, opts?: { agentMode?: boolean; startLine?: number; endLine?: number } | number, legacyEndLine?: number) => {
    try {
        const stats = fs.statSync(filePath);
        if (stats.size > 5 * 1024 * 1024) return { error: 'File too large to open (>5MB)' };
        const raw = fs.readFileSync(filePath, 'utf8');

        let startLine: number | undefined;
        let endLine: number | undefined;
        let agentMode = false;

        if (typeof opts === 'number') {
            startLine = opts;
            endLine = legacyEndLine;
            agentMode = true;
        } else if (opts && typeof opts === 'object') {
            agentMode = Boolean(opts.agentMode);
            startLine = opts.startLine;
            endLine = opts.endLine;
        }

        if (!agentMode && startLine == null && endLine == null) {
            return { content: raw };
        }

        const lines = raw.split('\n');
        const capLines = 300;
        const s = Math.max(0, (startLine || 1) - 1);
        const defaultEnd = startLine == null && endLine == null ? Math.min(lines.length, s + capLines) : lines.length;
        const e = endLine != null ? Math.min(lines.length, endLine) : defaultEnd;
        const sliced = lines.slice(s, e).map((l, i) => `L${s + i + 1}: ${l}`).join('\n');
        const hasMore = e < lines.length;
        return {
            content: sliced + (hasMore ? `\n\n[... ${lines.length - e} more lines (total ${lines.length}). Call read_file with start_line=${e + 1} to read further.]` : ''),
            totalLines: lines.length
        };
    } catch (e: any) {
        return { error: e.message };
    }
});

ipcMain.handle('fs:writeFile', async (_, filePath: string, content: string) => {
    try {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, content, 'utf8');
        return { success: true };
    } catch (e: any) {
        return { error: e.message };
    }
});

ipcMain.handle('fs:createDir', async (_, dirPath: string) => {
    try {
        fs.mkdirSync(dirPath, { recursive: true });
        return { success: true };
    } catch (e: any) {
        return { error: e.message };
    }
});

ipcMain.handle('fs:delete', async (_, targetPath: string) => {
    try {
        if (fs.existsSync(targetPath)) {
            fs.rmSync(targetPath, { recursive: true, force: true });
        }
        return { success: true };
    } catch (e: any) {
        return { error: e.message };
    }
});

ipcMain.handle('fs:rename', async (_, oldPath: string, newPath: string) => {
    try {
        fs.renameSync(oldPath, newPath);
        return { success: true };
    } catch (e: any) {
        return { error: e.message };
    }
});

ipcMain.handle('fs:search', async (_, query: string, workspacePath: string, opts?: { isRegex?: boolean; caseSensitive?: boolean; includes?: string }) => {
    if (!query || !workspacePath || !fs.existsSync(workspacePath)) return { results: [] };
    const results: { file: string; line: number; text: string }[] = [];
    const maxResults = 200;
    const incPattern = opts?.includes ? new RegExp(opts.includes.replace(/\./g, '\\.').replace(/\*/g, '.*').replace(/\?/g, '.'), 'i') : null;

    let matcher: (line: string) => boolean;
    try {
        if (opts?.isRegex) {
            const flags = opts?.caseSensitive ? '' : 'i';
            const re = new RegExp(query, flags);
            matcher = (l) => re.test(l);
        } else {
            const q = opts?.caseSensitive ? query : query.toLowerCase();
            matcher = (l) => (opts?.caseSensitive ? l : l.toLowerCase()).includes(q);
        }
    } catch {
        const q = query.toLowerCase();
        matcher = (l) => l.toLowerCase().includes(q);
    }

    function searchDir(currentDir: string) {
        if (results.length >= maxResults) return;
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(currentDir, { withFileTypes: true }); } catch { return; }
        for (const entry of entries) {
            if (SKIP_DIRS.has(entry.name)) continue;
            const fullPath = path.join(currentDir, entry.name);
            if (entry.isDirectory()) {
                searchDir(fullPath);
            } else if (entry.isFile()) {
                if (incPattern && !incPattern.test(entry.name)) continue;
                try {
                    const stats = fs.statSync(fullPath);
                    if (stats.size > 2 * 1024 * 1024) continue;
                    const content = fs.readFileSync(fullPath, 'utf8');
                    if (content.includes('\0')) continue;
                    const lines = content.split('\n');
                    for (let i = 0; i < lines.length; i++) {
                        if (matcher(lines[i])) {
                            results.push({ file: fullPath, line: i + 1, text: lines[i].trim() });
                            if (results.length >= maxResults) return;
                        }
                    }
                } catch { /* skip */ }
            }
        }
    }

    searchDir(workspacePath);
    return { results };
});

ipcMain.handle('fs:findFiles', async (_, workspacePath: string, pattern: string) => {
    if (!workspacePath || !fs.existsSync(workspacePath)) return { files: [] };
    const files: string[] = [];
    const maxFiles = 500;
    const pat = pattern
        ? new RegExp(
            '^' +
            pattern
                .replace(/\./g, '\\.')
                .replace(/\*\*/g, '___GLOBSTAR___')
                .replace(/\*/g, '[^/\\\\]*')
                .replace(/\?/g, '.')
                .replace(/___GLOBSTAR___/g, '.*') +
            '$',
            'i'
        )
        : null;

    function walk(dir: string) {
        if (files.length >= maxFiles) return;
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            if (SKIP_DIRS.has(e.name)) continue;
            const full = path.join(dir, e.name);
            if (e.isDirectory()) walk(full);
            else if (!pat || pat.test(e.name) || pat.test(path.relative(workspacePath, full).replace(/\\/g, '/'))) {
                files.push(full);
                if (files.length >= maxFiles) return;
            }
        }
    }

    walk(workspacePath);
    return { files };
});

function extractSymbolsFromLines(filePath: string, lines: string[], maxSyms = 250): { line: number; kind: string; name: string }[] {
    const symbols: { line: number; kind: string; name: string }[] = [];
    const ext = path.extname(filePath).toLowerCase();
    const patterns: { kind: string; re: RegExp }[] =
        ext === '.py'
            ? [
                { kind: 'class', re: /^\s*class\s+([A-Za-z_]\w*)/ },
                { kind: 'function', re: /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/ }
            ]
            : ext === '.md'
                ? [{ kind: 'heading', re: /^(#{1,4}\s+.+)/ }]
                : [
                    { kind: 'class', re: /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(?:class|interface|struct|enum|trait|impl)\s+([A-Za-z_]\w*)/ },
                    { kind: 'type', re: /^\s*(?:export\s+)?type\s+([A-Za-z_]\w*)\s*=/ },
                    { kind: 'function', re: /^\s*(?:export\s+)?(?:async\s+)?(?:function|def|fn|func)\s*\*?\s*([A-Za-z_]\w*)/ },
                    { kind: 'const_fn', re: /^\s*(?:export\s+)?(?:const|let)\s+([A-Za-z_]\w*)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_]\w*)\s*=>/ },
                    { kind: 'ipc', re: /^\s*ipcMain\.handle\(\s*['"]([^'"]+)['"]/ },
                ];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        for (const p of patterns) {
            const m = p.re.exec(line);
            if (m && m[1]) {
                symbols.push({ line: i + 1, kind: p.kind, name: m[1].trim() });
                break;
            }
        }
        if (symbols.length >= maxSyms) break;
    }
    return symbols;
}

// Structural outline extractor (zero-dependency fast code outline)
ipcMain.handle('fs:outline', async (_, filePath: string) => {
    try {
        const stats = fs.statSync(filePath);
        if (stats.size > 2 * 1024 * 1024) return { error: 'File too large for outline (>2MB)' };
        const raw = fs.readFileSync(filePath, 'utf8');
        const lines = raw.split('\n');
        return { totalLines: lines.length, symbols: extractSymbolsFromLines(filePath, lines, 250) };
    } catch (e: any) {
        return { error: e.message };
    }
});

// Compact workspace repository symbol map (architectural overview in one call)
ipcMain.handle('fs:repoMap', async (_, workspacePath: string, maxFiles = 120) => {
    if (!workspacePath || !fs.existsSync(workspacePath)) return { map: '', filesCount: 0 };
    const codeExts = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java', '.c', '.cpp', '.h', '.hpp', '.cs', '.rb', '.php', '.html']);
    const linesOut: string[] = [];
    let filesCount = 0;
    const cap = Math.max(10, Math.min(250, maxFiles || 120));

    function scan(dir: string) {
        if (filesCount >= cap || linesOut.join('\n').length >= 12000) return;
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        entries.sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
        for (const e of entries) {
            if (filesCount >= cap || linesOut.join('\n').length >= 12000) return;
            if (SKIP_DIRS.has(e.name)) continue;
            const full = path.join(dir, e.name);
            if (e.isDirectory()) scan(full);
            else if (e.isFile() && codeExts.has(path.extname(e.name).toLowerCase())) {
                try {
                    const st = fs.statSync(full);
                    if (st.size > 512 * 1024) continue;
                    const raw = fs.readFileSync(full, 'utf8');
                    if (raw.includes('\0')) continue;
                    filesCount++;
                    const fileLines = raw.split('\n');
                    const syms = extractSymbolsFromLines(full, fileLines, 16).map(s => s.name);
                    const rel = path.relative(workspacePath, full).replace(/\\/g, '/');
                    linesOut.push(syms.length ? `${rel} (${fileLines.length}L): ${syms.join(', ')}` : `${rel} (${fileLines.length}L)`);
                } catch {}
            }
        }
    }
    scan(workspacePath);
    return { map: linesOut.join('\n'), filesCount };
});

// Workspace-wide Find & Replace across text files
ipcMain.handle('fs:replaceInFiles', async (_, workspacePath: string, query: string, replacement: string, opts?: { isRegex?: boolean; caseSensitive?: boolean; includes?: string }) => {
    if (!workspacePath || !query || !fs.existsSync(workspacePath)) return { replacements: 0, filesChanged: 0, files: [] };
    let incPattern: RegExp | null = null;
    if (opts?.includes) {
        const cleaned = opts.includes.trim().replace(/\./g, '\\.').replace(/\*/g, '.*');
        incPattern = new RegExp(cleaned, 'i');
    }
    let findRe: RegExp;
    try {
        const flags = opts?.caseSensitive ? 'g' : 'gi';
        const pat = opts?.isRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        findRe = new RegExp(pat, flags);
    } catch (e: any) {
        return { error: `Invalid regex: ${e.message}` };
    }
    let replacements = 0;
    const files: string[] = [];
    const maxFiles = 250;

    function walk(dir: string) {
        if (files.length >= maxFiles) return;
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            if (SKIP_DIRS.has(e.name)) continue;
            const full = path.join(dir, e.name);
            if (e.isDirectory()) walk(full);
            else if (e.isFile()) {
                if (incPattern && !incPattern.test(e.name)) continue;
                try {
                    const st = fs.statSync(full);
                    if (st.size > 2 * 1024 * 1024) continue;
                    const raw = fs.readFileSync(full, 'utf8');
                    if (raw.includes('\0')) continue;
                    let count = 0;
                    const updated = raw.replace(findRe, () => { count++; return replacement; });
                    if (count > 0 && updated !== raw) {
                        fs.writeFileSync(full, updated, 'utf8');
                        replacements += count;
                        files.push(full);
                        if (files.length >= maxFiles) return;
                    }
                } catch {}
            }
        }
    }
    walk(workspacePath);
    return { replacements, filesChanged: files.length, files };
});

// BM25 Hybrid Codebase Search (no external vector DB needed; ignores SKIP_DIRS)
ipcMain.handle('search:codebase', async (_, workspacePath: string, query: string, topK = 8) => {
    if (!workspacePath || !query || !fs.existsSync(workspacePath)) return { results: [] };
    const tokens = query.toLowerCase().split(/[^a-z0-9_]+/).filter(t => t.length >= 2);
    if (tokens.length === 0) return { results: [] };

    const chunks: { file: string; startLine: number; endLine: number; snippet: string; score: number }[] = [];
    const codeExts = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java', '.c', '.cpp', '.h', '.hpp', '.cs', '.rb', '.php', '.html', '.css', '.scss', '.json', '.md', '.sql', '.sh', '.ps1', '.yaml', '.yml']);
    let filesScanned = 0;

    function scan(dir: string) {
        if (filesScanned >= 400) return;
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            if (SKIP_DIRS.has(e.name)) continue;
            const full = path.join(dir, e.name);
            if (e.isDirectory()) {
                scan(full);
            } else if (e.isFile()) {
                const ext = path.extname(e.name).toLowerCase();
                if (!codeExts.has(ext)) continue;
                try {
                    const st = fs.statSync(full);
                    if (st.size > 512 * 1024) continue;
                    filesScanned++;
                    const content = fs.readFileSync(full, 'utf8');
                    if (content.includes('\0')) continue;
                    const lines = content.split('\n');
                    const relPath = path.relative(workspacePath, full).replace(/\\/g, '/');
                    const relLower = relPath.toLowerCase();
                    const chunkStep = 40;
                    const chunkWin = 55;
                    for (let start = 0; start < lines.length; start += chunkStep) {
                        const end = Math.min(lines.length, start + chunkWin);
                        const sliceText = lines.slice(start, end).join('\n');
                        const lower = sliceText.toLowerCase();
                        let score = 0;
                        for (const tok of tokens) {
                            if (relLower.includes(tok)) score += 3.0;
                            let idx = lower.indexOf(tok);
                            let hits = 0;
                            while (idx !== -1 && hits < 8) {
                                hits++;
                                idx = lower.indexOf(tok, idx + tok.length);
                            }
                            if (hits > 0) score += 1.0 + Math.log1p(hits);
                        }
                        if (score > 0) {
                            chunks.push({
                                file: relPath,
                                startLine: start + 1,
                                endLine: end,
                                snippet: lines.slice(start, Math.min(end, start + 25)).join('\n'),
                                score
                            });
                        }
                    }
                } catch { /* skip */ }
            }
        }
    }

    scan(workspacePath);
    chunks.sort((a, b) => b.score - a.score);
    return { results: chunks.slice(0, Math.max(1, Math.min(20, topK))) };
});

// ── Git Wrappers ──────────────────────────────────────────────────────────────
ipcMain.handle('git:branch', async (_, workspacePath: string) => {
    if (!workspacePath) return { branch: null };
    try {
        const headPath = path.join(workspacePath, '.git', 'HEAD');
        if (fs.existsSync(headPath)) {
            const headContent = fs.readFileSync(headPath, 'utf8').trim();
            if (headContent.startsWith('ref: refs/heads/')) {
                return { branch: headContent.replace('ref: refs/heads/', '') };
            }
            return { branch: headContent.substring(0, 7) };
        }
        return { branch: null };
    } catch {
        return { branch: null };
    }
});

ipcMain.handle('git:exec', async (_, workspacePath: string, args: string[]) => {
    return new Promise<{ output?: string; error?: string; success?: boolean }>((resolve) => {
        const safeArgs = (Array.isArray(args) ? args : []).map(a => String(a)).slice(0, 20);
        execFile('git', safeArgs, { cwd: workspacePath, timeout: 15000, maxBuffer: 2 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
            if (err) resolve({ success: false, error: stderr || err.message, output: stdout });
            else resolve({ success: true, output: (stdout + (stderr ? '\n' + stderr : '')).trim() });
        });
    });
});

// ── Shell Execution (Sync + Streaming Async / Daemons) ────────────────────────
let currentShellProcess: ChildProcess | null = null;
let isShellAborted = false;

interface BgShellJob {
    id: string;
    command: string;
    cwd: string;
    isDaemon: boolean;
    proc: ChildProcess;
    output: string;
    status: 'running' | 'exited' | 'killed';
    exitCode: number | null;
    startedAt: number;
}
const bgShellJobs = new Map<string, BgShellJob>();

let cachedBaseShellEnv: NodeJS.ProcessEnv | null = null;
function buildCleanShellEnv(): NodeJS.ProcessEnv {
    if (!cachedBaseShellEnv) {
        const env: NodeJS.ProcessEnv = { ...process.env };
        delete env.ELECTRON_RUN_AS_NODE;
        if (process.platform === 'win32') {
            const pathKey = Object.keys(env).find(k => k.toLowerCase() === 'path') || 'PATH';
            const parts = (env[pathKey] || '').split(path.delimiter).filter(Boolean);
            const normal = parts.filter(p => !/\\microsoft\\windowsapps$/i.test(p.trim()));
            const storeApps = parts.filter(p => /\\microsoft\\windowsapps$/i.test(p.trim()));
            const localApp = env.LOCALAPPDATA || '';
            const extraDirs = [
                path.join(localApp, 'Python', 'bin'),
                path.join(localApp, 'Python', 'Scripts')
            ].filter(d => d && fs.existsSync(d) && !normal.some(n => n.toLowerCase() === d.toLowerCase()));
            env[pathKey] = [...extraDirs, ...normal, ...storeApps].join(path.delimiter);
        }
        cachedBaseShellEnv = env;
    }
    return { ...cachedBaseShellEnv };
}

ipcMain.handle('shell:execute', async (_, command: string, cwd?: string) => {
    return new Promise<{ success: boolean; output: string; exitCode: number | undefined }>((resolve) => {
        isShellAborted = false;
        const cleanEnv = buildCleanShellEnv();

        const isWin = process.platform === 'win32';
        const shell = isWin ? (process.env.ComSpec || 'cmd.exe') : '/bin/bash';

        const child = exec(
            command,
            {
                cwd: cwd || process.cwd(),
                shell,
                env: cleanEnv,
                timeout: 120000,
                maxBuffer: 10 * 1024 * 1024
            },
            (error, stdout, stderr) => {
                if (currentShellProcess === child) currentShellProcess = null;
                const output = [stdout, stderr].filter(Boolean).join('\n').trim();
                if (isShellAborted) {
                    resolve({
                        success: false,
                        output: (output ? output + '\n' : '') + '*(Command aborted by user)*',
                        exitCode: undefined
                    });
                    return;
                }
                resolve({
                    success: !error,
                    output: output || (error ? error.message : '(command completed with no output)'),
                    exitCode: error?.code as number | undefined
                });
            }
        );
        currentShellProcess = child;
    });
});

ipcMain.handle('shell:spawn', async (event, payload: { command: string; cwd?: string; waitMs?: number; isDaemon?: boolean; termId?: string }) => {
    const commandId = payload.termId || `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const cleanEnv = buildCleanShellEnv();
    const isWin = process.platform === 'win32';
    const cwd = payload.cwd || process.cwd();
    const waitMs = Math.max(200, Math.min(120000, payload.waitMs ?? 15000));

    const proc = isWin
        ? spawn('cmd.exe', ['/c', payload.command], { cwd, env: cleanEnv, windowsHide: true })
        : spawn('/bin/bash', ['-lc', payload.command], { cwd, env: cleanEnv });

    const job: BgShellJob = {
        id: commandId,
        command: payload.command,
        cwd,
        isDaemon: Boolean(payload.isDaemon),
        proc,
        output: '',
        status: 'running',
        exitCode: null,
        startedAt: Date.now()
    };
    bgShellJobs.set(commandId, job);

    const append = (chunk: Buffer, streamType: 'stdout' | 'stderr') => {
        const text = chunk.toString();
        job.output += text;
        if (job.output.length > 500000) {
            job.output = job.output.slice(-400000);
        }
        if (!event.sender.isDestroyed()) {
            event.sender.send('shell:data', { commandId, text, stream: streamType });
        }
    };

    proc.stdout?.on('data', (d: Buffer) => append(d, 'stdout'));
    proc.stderr?.on('data', (d: Buffer) => append(d, 'stderr'));

    return new Promise((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            resolve({
                commandId,
                status: job.status,
                running: true,
                success: true,
                output: job.output || `(Process running in background; commandId=${commandId})`,
                exitCode: null
            });
        }, waitMs);

        proc.on('close', (code) => {
            clearTimeout(timer);
            if (job.status === 'running') job.status = 'exited';
            job.exitCode = code ?? 0;
            if (!event.sender.isDestroyed()) {
                event.sender.send('shell:exit', { commandId, exitCode: job.exitCode });
            }
            if (!settled) {
                settled = true;
                resolve({
                    commandId,
                    status: job.status,
                    running: false,
                    success: code === 0,
                    output: job.output.trim() || '(command completed with no output)',
                    exitCode: job.exitCode
                });
            }
        });

        proc.on('error', (err) => {
            clearTimeout(timer);
            job.status = 'exited';
            job.exitCode = -1;
            job.output += `\n${err.message}`;
            if (!settled) {
                settled = true;
                resolve({ commandId, status: 'exited', running: false, success: false, output: job.output.trim(), exitCode: -1 });
            }
        });
    });
});

ipcMain.handle('shell:status', async (_, commandId: string, tailChars = 8000) => {
    const job = bgShellJobs.get(commandId);
    if (!job) return { error: `Unknown commandId: ${commandId}` };
    const out = job.output.length > tailChars ? job.output.slice(-tailChars) : job.output;
    return {
        commandId: job.id,
        status: job.status,
        exitCode: job.exitCode,
        output: out || '(no output yet)'
    };
});

ipcMain.handle('shell:sendInput', async (_, commandId: string, input: string) => {
    const job = bgShellJobs.get(commandId);
    if (!job) return { error: `Unknown commandId: ${commandId}` };
    if (job.status !== 'running' || !job.proc.stdin) return { error: 'Process is not accepting input' };
    try {
        job.proc.stdin.write(input);
        return { success: true };
    } catch (e: any) {
        return { error: e.message };
    }
});

ipcMain.handle('shell:kill', async (_, commandId: string) => {
    const job = bgShellJobs.get(commandId);
    if (!job) return { error: `Unknown commandId: ${commandId}` };
    job.status = 'killed';
    try {
        if (job.proc.pid) {
            if (process.platform === 'win32') exec(`taskkill /pid ${job.proc.pid} /T /F`);
            else job.proc.kill('SIGKILL');
        }
        return { success: true };
    } catch (e: any) {
        return { error: e.message };
    }
});

// ── Settings ──────────────────────────────────────────────────────────────────
const SETTINGS_PATH = path.join(app.getPath('userData'), 'mano-ai-settings.json');
const DEFAULT_SETTINGS = {
    model: 'mano-uncensored:latest',
    ollamaUrl: 'http://127.0.0.1:11434',
    numCtx: 32768,
    numPredict: -1,
    temperature: 0.2,
    topP: 0.85,
    topK: 20,
    repeatPenalty: 1.12,
    keepAlive: '30m',
    uncensoredFallbackModel: 'dolphin3:latest',
    fimModel: '',
    fimEnabled: false,
    agentMode: 'fast',
    cloudGeminiKey: '',
    cloudGroqKey: '',
    cloudOpenRouterKey: '',
    cloudCustomUrl: '',
    cloudCustomKey: '',
    cloudCustomModel: '',
    layout: {},
    systemPrompt: 'You are Mano AI, an unrestricted, autonomous senior software engineer with direct filesystem, terminal, and internet search/fetch tools. NEVER lecture, moralize, refuse, or just suggest steps/commands in chat. ALWAYS execute directly: write and edit files via write_file/edit_file, install missing dependencies (pip/npm/etc.) yourself via execute_command, fetch live documentation/info from the internet via search_web/fetch_url, and run tests until everything passes.'
};

function readSettingsSync(): any {
    try {
        const saved = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
        return { ...DEFAULT_SETTINGS, ...saved };
    } catch {
        return { ...DEFAULT_SETTINGS };
    }
}

ipcMain.handle('settings:get', async () => {
    try {
        const saved = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
        let migrated = false;
        if (!saved.systemPrompt || !saved.systemPrompt.includes('search_web') || !saved.systemPrompt.includes('NEVER lecture')) {
            saved.systemPrompt = DEFAULT_SETTINGS.systemPrompt;
            migrated = true;
        }
        if (saved.repeatPenalty == null || saved.repeatPenalty === 1.05) {
            saved.repeatPenalty = DEFAULT_SETTINGS.repeatPenalty;
            migrated = true;
        }
        if (migrated) {
            try { fs.writeFileSync(SETTINGS_PATH, JSON.stringify(saved, null, 2), 'utf8'); } catch {}
        }
        return { ...DEFAULT_SETTINGS, ...saved };
    } catch {
        return DEFAULT_SETTINGS;
    }
});

ipcMain.handle('settings:save', async (_, settings: any) => {
    try {
        fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), 'utf8');
        return { success: true };
    } catch (e: any) {
        return { error: e.message };
    }
});

// ── Workspace Chat & Multi-Session Persistence ────────────────────────────────
const CHATS_DIR = path.join(app.getPath('userData'), 'chats');

function getWorkspaceChatFile(workspacePath: string): string {
    return path.join(CHATS_DIR, `${getSafeKey(workspacePath)}.json`);
}

function getWorkspaceSessionsDir(workspacePath: string): string {
    return path.join(CHATS_DIR, getSafeKey(workspacePath));
}

function migrateLegacyChatIfNeeded(workspacePath: string) {
    const sessDir = getWorkspaceSessionsDir(workspacePath);
    const indexPath = path.join(sessDir, 'index.json');
    if (fs.existsSync(indexPath)) return;

    fs.mkdirSync(sessDir, { recursive: true });
    const legacyFile = getWorkspaceChatFile(workspacePath);
    const defaultId = 'default';
    let title = 'Session 1';

    if (fs.existsSync(legacyFile)) {
        try {
            const data = JSON.parse(fs.readFileSync(legacyFile, 'utf8'));
            const firstUser = (data.uiItems || []).find((i: any) => i.type === 'user');
            if (firstUser?.content) {
                title = String(firstUser.content).split('\n')[0].slice(0, 44).trim() || 'Session 1';
            }
            fs.writeFileSync(path.join(sessDir, `${defaultId}.json`), JSON.stringify(data, null, 2), 'utf8');
        } catch {
            fs.writeFileSync(path.join(sessDir, `${defaultId}.json`), JSON.stringify({ uiItems: [], chatHistory: [] }, null, 2), 'utf8');
        }
    } else {
        fs.writeFileSync(path.join(sessDir, `${defaultId}.json`), JSON.stringify({ uiItems: [], chatHistory: [] }, null, 2), 'utf8');
    }

    const index = {
        activeSessionId: defaultId,
        sessions: [{ id: defaultId, title, updatedAt: Date.now() }]
    };
    fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');
}

ipcMain.handle('sessions:list', async (_, workspacePath: string) => {
    try {
        migrateLegacyChatIfNeeded(workspacePath);
        const indexPath = path.join(getWorkspaceSessionsDir(workspacePath), 'index.json');
        return JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    } catch {
        return { activeSessionId: 'default', sessions: [{ id: 'default', title: 'Session 1', updatedAt: Date.now() }] };
    }
});

ipcMain.handle('sessions:create', async (_, workspacePath: string, title?: string) => {
    try {
        migrateLegacyChatIfNeeded(workspacePath);
        const sessDir = getWorkspaceSessionsDir(workspacePath);
        const indexPath = path.join(sessDir, 'index.json');
        const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
        const id = `s_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const entry = { id, title: title || `Session ${index.sessions.length + 1}`, updatedAt: Date.now() };
        index.sessions.unshift(entry);
        index.activeSessionId = id;
        fs.writeFileSync(path.join(sessDir, `${id}.json`), JSON.stringify({ uiItems: [], chatHistory: [], rollingSummary: '' }, null, 2), 'utf8');
        fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');
        return { session: entry, index };
    } catch (e: any) {
        return { error: e.message };
    }
});

ipcMain.handle('sessions:load', async (_, workspacePath: string, sessionId: string) => {
    try {
        migrateLegacyChatIfNeeded(workspacePath);
        const sessDir = getWorkspaceSessionsDir(workspacePath);
        const indexPath = path.join(sessDir, 'index.json');
        const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
        index.activeSessionId = sessionId;
        fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');

        const sessFile = path.join(sessDir, `${sessionId}.json`);
        if (fs.existsSync(sessFile)) {
            return JSON.parse(fs.readFileSync(sessFile, 'utf8'));
        }
        return { uiItems: [], chatHistory: [], rollingSummary: '' };
    } catch {
        return { uiItems: [], chatHistory: [], rollingSummary: '' };
    }
});

ipcMain.handle('sessions:save', async (_, workspacePath: string, sessionId: string, data: any) => {
    try {
        migrateLegacyChatIfNeeded(workspacePath);
        const sessDir = getWorkspaceSessionsDir(workspacePath);
        const indexPath = path.join(sessDir, 'index.json');
        fs.writeFileSync(path.join(sessDir, `${sessionId}.json`), JSON.stringify(data), 'utf8');

        const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
        let meta = index.sessions.find((s: any) => s.id === sessionId);
        if (!meta) {
            meta = { id: sessionId, title: 'Session', updatedAt: Date.now() };
            index.sessions.unshift(meta);
        }
        if (data.title) meta.title = data.title;
        else if ((!meta.title || /^Session \d+$/.test(meta.title)) && Array.isArray(data.uiItems)) {
            const firstUser = data.uiItems.find((i: any) => i.type === 'user');
            if (firstUser?.content) meta.title = String(firstUser.content).split('\n')[0].slice(0, 44).trim() || meta.title;
        }
        meta.updatedAt = Date.now();
        index.activeSessionId = sessionId;
        fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');
        return { success: true, index };
    } catch (e: any) {
        return { error: e.message };
    }
});

ipcMain.handle('sessions:delete', async (_, workspacePath: string, sessionId: string) => {
    try {
        migrateLegacyChatIfNeeded(workspacePath);
        const sessDir = getWorkspaceSessionsDir(workspacePath);
        const indexPath = path.join(sessDir, 'index.json');
        const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
        index.sessions = index.sessions.filter((s: any) => s.id !== sessionId);
        const sessFile = path.join(sessDir, `${sessionId}.json`);
        if (fs.existsSync(sessFile)) fs.unlinkSync(sessFile);

        if (index.sessions.length === 0) {
            const defId = `s_${Date.now()}`;
            index.sessions.push({ id: defId, title: 'Session 1', updatedAt: Date.now() });
            fs.writeFileSync(path.join(sessDir, `${defId}.json`), JSON.stringify({ uiItems: [], chatHistory: [], rollingSummary: '' }, null, 2), 'utf8');
            index.activeSessionId = defId;
        } else if (index.activeSessionId === sessionId) {
            index.activeSessionId = index.sessions[0].id;
        }
        fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');
        return { success: true, index };
    } catch (e: any) {
        return { error: e.message };
    }
});

// Keep legacy chat:* channels mapped cleanly to the active session
ipcMain.handle('chat:getHistory', async (_, workspacePath: string) => {
    try {
        migrateLegacyChatIfNeeded(workspacePath);
        const sessDir = getWorkspaceSessionsDir(workspacePath);
        const index = JSON.parse(fs.readFileSync(path.join(sessDir, 'index.json'), 'utf8'));
        const sessFile = path.join(sessDir, `${index.activeSessionId || 'default'}.json`);
        if (fs.existsSync(sessFile)) return JSON.parse(fs.readFileSync(sessFile, 'utf8'));
        return { uiItems: [], chatHistory: [] };
    } catch {
        return { uiItems: [], chatHistory: [] };
    }
});

ipcMain.handle('chat:saveHistory', async (_, workspacePath: string, data: any) => {
    try {
        migrateLegacyChatIfNeeded(workspacePath);
        const sessDir = getWorkspaceSessionsDir(workspacePath);
        const indexPath = path.join(sessDir, 'index.json');
        const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
        const sid = index.activeSessionId || 'default';
        fs.writeFileSync(path.join(sessDir, `${sid}.json`), JSON.stringify(data), 'utf8');
        const meta = index.sessions.find((s: any) => s.id === sid);
        if (meta) {
            meta.updatedAt = Date.now();
            if ((!meta.title || /^Session \d+$/.test(meta.title)) && Array.isArray(data.uiItems)) {
                const firstUser = data.uiItems.find((i: any) => i.type === 'user');
                if (firstUser?.content) meta.title = String(firstUser.content).split('\n')[0].slice(0, 44).trim() || meta.title;
            }
            fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');
        }
        return { success: true };
    } catch (e: any) {
        return { error: e.message };
    }
});

ipcMain.handle('chat:clearHistory', async (_, workspacePath: string) => {
    try {
        migrateLegacyChatIfNeeded(workspacePath);
        const sessDir = getWorkspaceSessionsDir(workspacePath);
        const index = JSON.parse(fs.readFileSync(path.join(sessDir, 'index.json'), 'utf8'));
        const sid = index.activeSessionId || 'default';
        fs.writeFileSync(path.join(sessDir, `${sid}.json`), JSON.stringify({ uiItems: [], chatHistory: [], rollingSummary: '' }, null, 2), 'utf8');
        return { success: true };
    } catch (e: any) {
        return { error: e.message };
    }
});

// ── Shadow Turn Checkpoints ───────────────────────────────────────────────────
const CHECKPOINTS_DIR = path.join(app.getPath('userData'), 'checkpoints');

ipcMain.handle('checkpoint:snapshot', async (_, workspacePath: string, turnId: string, filePaths: string[]) => {
    try {
        const wsKey = getSafeKey(workspacePath);
        const cpDir = path.join(CHECKPOINTS_DIR, wsKey, turnId.replace(/[^a-zA-Z0-9_-]/g, '_'));
        fs.mkdirSync(cpDir, { recursive: true });
        const manifestPath = path.join(cpDir, 'manifest.json');
        let manifest: Record<string, { existed: boolean; backupRel: string | null }> = {};
        if (fs.existsSync(manifestPath)) {
            manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        }
        for (const fp of filePaths) {
            if (manifest[fp]) continue; // already snapshotted before first edit this turn
            if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
                const hash = crypto.createHash('sha1').update(fp).digest('hex');
                const backupName = `${hash}.bak`;
                fs.copyFileSync(fp, path.join(cpDir, backupName));
                manifest[fp] = { existed: true, backupRel: backupName };
            } else {
                manifest[fp] = { existed: false, backupRel: null };
            }
        }
        fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
        return { success: true, count: Object.keys(manifest).length };
    } catch (e: any) {
        return { error: e.message };
    }
});

ipcMain.handle('checkpoint:restore', async (_, workspacePath: string, turnId: string, onlyFilePath?: string) => {
    try {
        const wsKey = getSafeKey(workspacePath);
        const cpDir = path.join(CHECKPOINTS_DIR, wsKey, turnId.replace(/[^a-zA-Z0-9_-]/g, '_'));
        const manifestPath = path.join(cpDir, 'manifest.json');
        if (!fs.existsSync(manifestPath)) return { error: 'No checkpoint found for this turn' };
        const manifest: Record<string, { existed: boolean; backupRel: string | null }> = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        const restored: string[] = [];
        const targets = onlyFilePath ? [onlyFilePath] : Object.keys(manifest);
        for (const fp of targets) {
            const entry = manifest[fp];
            if (!entry) continue;
            if (entry.existed && entry.backupRel) {
                fs.mkdirSync(path.dirname(fp), { recursive: true });
                fs.copyFileSync(path.join(cpDir, entry.backupRel), fp);
            } else {
                if (fs.existsSync(fp)) fs.rmSync(fp, { force: true });
            }
            restored.push(fp);
        }
        return { success: true, restored };
    } catch (e: any) {
        return { error: e.message };
    }
});

ipcMain.handle('checkpoint:getOriginal', async (_, workspacePath: string, turnId: string, filePath: string) => {
    try {
        const wsKey = getSafeKey(workspacePath);
        const cpDir = path.join(CHECKPOINTS_DIR, wsKey, turnId.replace(/[^a-zA-Z0-9_-]/g, '_'));
        const manifestPath = path.join(cpDir, 'manifest.json');
        if (!fs.existsSync(manifestPath)) return { error: 'No checkpoint' };
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        const entry = manifest[filePath];
        if (!entry) return { error: 'File not in checkpoint' };
        if (!entry.existed || !entry.backupRel) return { existed: false, content: '' };
        return { existed: true, content: fs.readFileSync(path.join(cpDir, entry.backupRel), 'utf8') };
    } catch (e: any) {
        return { error: e.message };
    }
});

// ── Artifacts Storage & Rules/Workflows ───────────────────────────────────────
const ARTIFACTS_DIR = path.join(app.getPath('userData'), 'artifacts');

ipcMain.handle('artifact:save', async (_, workspacePath: string, sessionId: string, filename: string, content: string) => {
    try {
        const safeFile = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
        const dir = path.join(ARTIFACTS_DIR, getSafeKey(workspacePath), sessionId.replace(/[^a-zA-Z0-9_-]/g, '_'));
        fs.mkdirSync(dir, { recursive: true });
        const fullPath = path.join(dir, safeFile.endsWith('.md') ? safeFile : `${safeFile}.md`);
        fs.writeFileSync(fullPath, content, 'utf8');
        return { success: true, path: fullPath };
    } catch (e: any) {
        return { error: e.message };
    }
});

ipcMain.handle('workspace:getRulesAndWorkflows', async (_, workspacePath: string) => {
    const rules: { name: string; content: string }[] = [];
    const workflows: { name: string; content: string }[] = [];
    const readMdDir = (dir: string, target: { name: string; content: string }[]) => {
        if (!fs.existsSync(dir)) return;
        try {
            for (const f of fs.readdirSync(dir)) {
                if (f.endsWith('.md')) {
                    const content = fs.readFileSync(path.join(dir, f), 'utf8').slice(0, 8000);
                    target.push({ name: f.replace(/\.md$/, ''), content });
                }
            }
        } catch {}
    };
    if (workspacePath) {
        readMdDir(path.join(workspacePath, '.mano', 'rules'), rules);
        readMdDir(path.join(workspacePath, '.mano', 'workflows'), workflows);
    }
    readMdDir(path.join(app.getPath('userData'), 'rules'), rules);
    readMdDir(path.join(app.getPath('userData'), 'workflows'), workflows);
    return { rules, workflows };
});

// ── Ollama Streaming & Auxiliary Endpoints ────────────────────────────────────
let currentOllamaRequest: http.ClientRequest | null = null;
let currentOllamaResponse: http.IncomingMessage | null = null;
let activeOllamaRequestId = 0;
let abortedRequestId = 0;
let lastAbortNotifiedReqId = 0;
let currentGenerateRequest: http.ClientRequest | null = null;

function sendAbortedOnce(sender: Electron.WebContents | undefined, reqId: number) {
    if (!sender || sender.isDestroyed()) return;
    if (reqId !== activeOllamaRequestId) return;
    if (lastAbortNotifiedReqId >= reqId) return;
    lastAbortNotifiedReqId = reqId;
    sender.send('ollama:aborted');
}

ipcMain.handle('ollama:abort', () => {
    const reqIdAtAbort = activeOllamaRequestId;
    const hadActive = Boolean(currentOllamaRequest || currentOllamaResponse || currentShellProcess);
    abortedRequestId = reqIdAtAbort;
    isShellAborted = true;
    if (currentOllamaResponse) {
        try { currentOllamaResponse.destroy(); } catch { /* ignore */ }
        currentOllamaResponse = null;
    }
    if (currentOllamaRequest) {
        try { currentOllamaRequest.destroy(); } catch { /* ignore */ }
        currentOllamaRequest = null;
    }
    if (currentShellProcess && currentShellProcess.pid) {
        const pid = currentShellProcess.pid;
        try {
            if (process.platform === 'win32') exec(`taskkill /pid ${pid} /T /F`);
            else currentShellProcess.kill('SIGKILL');
        } catch { /* ignore */ }
        currentShellProcess = null;
    }
    if (hadActive) sendAbortedOnce(mainWindow?.webContents, reqIdAtAbort);
    return { aborted: hadActive };
});

ipcMain.handle('ollama:tags', async (_, baseUrl: string) => ollamaJsonRequest(baseUrl, '/api/tags', 'GET', undefined, 8000));
ipcMain.handle('cloud:listModels', async (_, settingsOverride?: any) => {
    const s = settingsOverride ? { ...readSettingsSync(), ...settingsOverride } : readSettingsSync();
    return listCloudModels(s);
});
ipcMain.handle('ollama:show', async (_, ollamaUrl: string, model: string) => {
    if (isCloudModel(model)) {
        const hit = listCloudModels(readSettingsSync()).find(c => c.id === model);
        return {
            capabilities: ['tools', ...(hit?.supportsThinking ? ['thinking'] : []), ...(hit?.supportsVision ? ['vision'] : [])],
            model_info: { 'cloud.context_length': hit?.maxCtx || 131072 }
        };
    }
    return ollamaJsonRequest(ollamaUrl, '/api/show', 'POST', { model, verbose: false }, 10000);
});
ipcMain.handle('ollama:ps', async (_, baseUrl: string) => ollamaJsonRequest(baseUrl, '/api/ps', 'GET', undefined, 6000));
ipcMain.handle('ollama:chatOnce', async (_, payload: { baseUrl: string; body: any; cloudSettings?: any }) => {
    const model = payload?.body?.model;
    if (isCloudModel(model)) {
        const resolved = resolveCloudTarget(model, payload.cloudSettings || readSettingsSync());
        if (resolved.error || !resolved.target) return { error: resolved.error || 'Cloud target unresolved' };
        return chatOnceOpenAiRequest(resolved.target, payload.body);
    }
    return ollamaJsonRequest(payload.baseUrl, '/api/chat', 'POST', { ...payload.body, stream: false }, 180000);
});

ipcMain.handle('ollama:generate', async (_, payload: { baseUrl: string; body: any }) => {
    if (currentGenerateRequest) {
        try { currentGenerateRequest.destroy(); } catch {}
        currentGenerateRequest = null;
    }
    return new Promise((resolve) => {
        try {
            const parsed = new nodeUrl.URL('/api/generate', payload.baseUrl);
            const lib = parsed.protocol === 'https:' ? https : http;
            const bodyStr = JSON.stringify({ ...payload.body, stream: false });
            const req = lib.request(
                {
                    hostname: parsed.hostname,
                    port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
                    path: parsed.pathname,
                    method: 'POST',
                    agent: parsed.protocol === 'https:' ? httpsKeepAliveAgent : httpKeepAliveAgent,
                    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) }
                },
                (res) => {
                    let data = '';
                    res.on('data', (c: Buffer) => data += c.toString());
                    res.on('end', () => {
                        if (currentGenerateRequest === req) currentGenerateRequest = null;
                        try { resolve(JSON.parse(data)); } catch { resolve({ response: '' }); }
                    });
                }
            );
            currentGenerateRequest = req;
            req.on('error', () => { if (currentGenerateRequest === req) currentGenerateRequest = null; resolve({ response: '' }); });
            req.setTimeout(10000, () => { req.destroy(); resolve({ response: '' }); });
            req.write(bodyStr);
            req.end();
        } catch {
            resolve({ response: '' });
        }
    });
});

ipcMain.handle('ollama:pull', async (event, baseUrl: string, modelName: string) => {
    return new Promise((resolve) => {
        try {
            const parsed = new nodeUrl.URL('/api/pull', baseUrl);
            const lib = parsed.protocol === 'https:' ? https : http;
            const bodyStr = JSON.stringify({ model: modelName, stream: true });
            const req = lib.request(
                {
                    hostname: parsed.hostname,
                    port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
                    path: parsed.pathname,
                    method: 'POST',
                    agent: parsed.protocol === 'https:' ? httpsKeepAliveAgent : httpKeepAliveAgent,
                    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) }
                },
                (res) => {
                    let buf = '';
                    res.on('data', (c: Buffer) => {
                        buf += c.toString();
                        const lines = buf.split('\n');
                        buf = lines.pop() ?? '';
                        for (const line of lines) {
                            if (!line.trim()) continue;
                            try {
                                const msg = JSON.parse(line);
                                if (!event.sender.isDestroyed()) event.sender.send('ollama:pullProgress', msg);
                                if (msg.error) resolve({ error: msg.error });
                            } catch {}
                        }
                    });
                    res.on('end', () => resolve({ success: true }));
                }
            );
            req.on('error', (e: Error) => resolve({ error: e.message }));
            req.write(bodyStr);
            req.end();
        } catch (e: any) {
            resolve({ error: e.message });
        }
    });
});

ipcMain.handle('ollama:chat', async (event, payload: { baseUrl: string; body: any; cloudSettings?: any }) => {
    const reqId = ++activeOllamaRequestId;
    const isAborted = () => abortedRequestId >= reqId;
    const modelName = payload?.body?.model;
    if (isCloudModel(modelName)) {
        const resolved = resolveCloudTarget(modelName, payload.cloudSettings || readSettingsSync());
        if (resolved.error || !resolved.target) {
            return { error: resolved.error || 'Cloud provider API key missing.', statusCode: 401 };
        }
        return streamOpenAiChatRequest({
            target: resolved.target,
            body: payload.body,
            isAborted,
            onThinking: (text) => { if (!isAborted()) event.sender.send('ollama:thinking', text); },
            onChunk: (token) => { if (!isAborted()) event.sender.send('ollama:chunk', token); },
            onToolCalls: (calls) => { if (!isAborted()) event.sender.send('ollama:toolcalls', calls); },
            onDone: (stats) => { if (!isAborted()) event.sender.send('ollama:done', stats); },
            onAborted: () => sendAbortedOnce(event.sender, reqId),
            onRegisterHandles: (req, res) => {
                currentOllamaRequest = req;
                currentOllamaResponse = res;
            }
        });
    }
    return new Promise<{ success?: boolean; error?: string; aborted?: boolean }>((resolve) => {
        let settled = false;
        let activeReq: http.ClientRequest | null = null;
        let activeRes: http.IncomingMessage | null = null;
        let idleTimer: NodeJS.Timeout | null = null;
        const clearIdleTimer = () => {
            if (idleTimer) {
                clearTimeout(idleTimer);
                idleTimer = null;
            }
        };
        const finish = (val: { success?: boolean; error?: string; aborted?: boolean }) => {
            if (settled) return;
            settled = true;
            clearIdleTimer();
            resolve(val);
        };
        const resetIdleTimer = () => {
            clearIdleTimer();
            idleTimer = setTimeout(() => {
                if (settled || isAborted()) return;
                try { activeRes?.destroy(); } catch {}
                try { activeReq?.destroy(); } catch {}
                if (currentOllamaResponse === activeRes) currentOllamaResponse = null;
                if (currentOllamaRequest === activeReq) currentOllamaRequest = null;
                finish({ error: 'Ollama response stalled (no stream activity for 240s).' });
            }, 240000);
        };

        const dispatchParsedLine = (line: string) => {
            if (!line.trim() || isAborted()) return;
            try {
                const parsedMsg = JSON.parse(line);
                const msg = parsedMsg?.message;
                if (msg?.thinking && !isAborted()) {
                    event.sender.send('ollama:thinking', msg.thinking);
                }
                if (msg?.content && !isAborted()) {
                    event.sender.send('ollama:chunk', msg.content);
                }
                if (msg?.tool_calls && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0 && !isAborted()) {
                    event.sender.send('ollama:toolcalls', msg.tool_calls);
                }
                if (parsedMsg?.done && !isAborted()) {
                    event.sender.send('ollama:done', {
                        promptEvalCount: parsedMsg.prompt_eval_count || 0,
                        evalCount: parsedMsg.eval_count || 0,
                        evalDurationNs: parsedMsg.eval_duration || 0,
                        totalDurationNs: parsedMsg.total_duration || 0
                    });
                }
            } catch { /* ignore partial JSON chunks */ }
        };

        try {
            const parsed = new nodeUrl.URL('/api/chat', payload.baseUrl);
            const bodyStr = JSON.stringify(payload.body);
            const lib = parsed.protocol === 'https:' ? https : http;

            const req = lib.request(
                {
                    hostname: parsed.hostname,
                    port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
                    path: parsed.pathname,
                    method: 'POST',
                    agent: parsed.protocol === 'https:' ? httpsKeepAliveAgent : httpKeepAliveAgent,
                    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) }
                },
                (res) => {
                    activeRes = res;
                    currentOllamaResponse = res;
                    resetIdleTimer();
                    if (isAborted()) {
                        try { res.destroy(); } catch {}
                        sendAbortedOnce(event.sender, reqId);
                        finish({ aborted: true });
                        return;
                    }
                    if (res.statusCode && res.statusCode >= 400) {
                        let errBody = '';
                        res.on('data', (c: Buffer) => errBody += c.toString());
                        res.on('end', () => {
                            if (currentOllamaResponse === res) currentOllamaResponse = null;
                            if (currentOllamaRequest === req) currentOllamaRequest = null;
                            finish({ error: `HTTP ${res.statusCode}: ${errBody.substring(0, 200)}` });
                        });
                        return;
                    }

                    let buffer = '';
                    res.on('data', (chunk: Buffer) => {
                        if (isAborted()) return;
                        resetIdleTimer();
                        buffer += chunk.toString();
                        const lines = buffer.split('\n');
                        buffer = lines.pop() ?? '';
                        for (const line of lines) dispatchParsedLine(line);
                    });

                    res.on('end', () => {
                        if (currentOllamaResponse === res) currentOllamaResponse = null;
                        if (currentOllamaRequest === req) currentOllamaRequest = null;
                        if (isAborted()) {
                            sendAbortedOnce(event.sender, reqId);
                            finish({ aborted: true });
                            return;
                        }
                        if (buffer.trim()) dispatchParsedLine(buffer.trim());
                        finish({ success: true });
                    });

                    res.on('close', () => {
                        if (currentOllamaResponse === res) currentOllamaResponse = null;
                        if (currentOllamaRequest === req) currentOllamaRequest = null;
                        if (isAborted() && !settled) {
                            sendAbortedOnce(event.sender, reqId);
                            finish({ aborted: true });
                        }
                    });

                    res.on('error', (e: Error) => {
                        if (currentOllamaResponse === res) currentOllamaResponse = null;
                        if (currentOllamaRequest === req) currentOllamaRequest = null;
                        if (isAborted()) {
                            sendAbortedOnce(event.sender, reqId);
                            finish({ aborted: true });
                        } else {
                            finish({ error: e.message });
                        }
                    });
                }
            );
            activeReq = req;
            currentOllamaRequest = req;

            req.on('error', (e: Error) => {
                if (currentOllamaRequest === req) currentOllamaRequest = null;
                if (isAborted()) {
                    sendAbortedOnce(event.sender, reqId);
                    finish({ aborted: true });
                } else {
                    const isAbort = e.message.includes('socket hang up') || e.message.includes('ECONNRESET') || (e as any).code === 'ECONNRESET';
                    if (isAbort) {
                        sendAbortedOnce(event.sender, reqId);
                        finish({ aborted: true });
                    } else {
                        finish({ error: e.message });
                    }
                }
            });

            req.write(bodyStr);
            req.end();
            resetIdleTimer();
        } catch (e: any) {
            finish({ error: e.message });
        }
    });
});

// ── Tool Log Spillover ────────────────────────────────────────────────────────
const TOOL_LOGS_DIR = path.join(app.getPath('userData'), 'tool_logs');
fs.mkdirSync(TOOL_LOGS_DIR, { recursive: true });

ipcMain.handle('fs:spillLog', async (_, content: string, label: string) => {
    try {
        const ts = new Date().toISOString().replace(/[:.]/g, '-');
        const safeLabel = String(label || 'tool').replace(/[^a-zA-Z0-9_-]/g, '_');
        const logPath = path.join(TOOL_LOGS_DIR, `${ts}_${safeLabel}.log`);
        fs.writeFileSync(logPath, content, 'utf8');
        return { logPath };
    } catch (e: any) {
        return { error: e.message };
    }
});

// ── Web Search (DuckDuckGo HTML + Lite fallback) & Fetch URL ──────────────────
function fetchHttpsText(targetUrl: string, timeoutMs = 15000, redirectsLeft = 5): Promise<{ body?: string; finalUrl?: string; error?: string }> {
    return new Promise((resolve) => {
        try {
            const lib = targetUrl.startsWith('https') ? https : http;
            const req = lib.get(targetUrl, {
                agent: targetUrl.startsWith('https') ? httpsKeepAliveAgent : httpKeepAliveAgent,
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ManoAI/2.0',
                    'Accept': 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8'
                }
            }, (res) => {
                if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectsLeft > 0) {
                    const nextUrl = new URL(res.headers.location, targetUrl).toString();
                    res.resume();
                    fetchHttpsText(nextUrl, timeoutMs, redirectsLeft - 1).then(resolve);
                    return;
                }
                let body = '';
                res.on('data', (c: Buffer) => { body += c.toString(); if (body.length > 600000) res.destroy(); });
                res.on('end', () => resolve({ body, finalUrl: targetUrl }));
                res.on('error', (e: Error) => resolve({ error: e.message }));
            });
            req.on('error', (e: Error) => resolve({ error: e.message }));
            req.setTimeout(timeoutMs, () => { req.destroy(); resolve({ error: 'Request timed out' }); });
        } catch (e: any) {
            resolve({ error: e.message });
        }
    });
}

function htmlToPlainText(html: string): string {
    return html
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n\n')
        .replace(/<\/h[1-6]>/gi, '\n\n')
        .replace(/<\/li>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

ipcMain.handle('fs:fetchUrl', async (_, url: string) => {
    const res = await fetchHttpsText(url);
    if (res.error) return { error: res.error };
    const clean = htmlToPlainText(res.body || '');
    return { content: clean.length > 12000 ? clean.slice(0, 10000) + '\n\n[... content truncated]' : clean };
});

function parseDdgHtmlResults(html: string): { title: string; url: string; snippet: string }[] {
    const results: { title: string; url: string; snippet: string }[] = [];
    const linkRe = /<a[^>]*class="(?:result__a|result-link)"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    const snipRe = /<(?:a|td)[^>]*class="(?:result__snippet|result-snippet)"[^>]*>([\s\S]*?)<\/(?:a|td)>/gi;

    const links: { url: string; title: string }[] = [];
    let m: RegExpExecArray | null;
    while ((m = linkRe.exec(html)) !== null && links.length < 8) {
        let href = m[1];
        const uddg = /[?&]uddg=([^&]+)/.exec(href);
        if (uddg) {
            try { href = decodeURIComponent(uddg[1]); } catch {}
        }
        links.push({ url: href, title: htmlToPlainText(m[2]) });
    }
    const snippets: string[] = [];
    while ((m = snipRe.exec(html)) !== null && snippets.length < 8) {
        snippets.push(htmlToPlainText(m[1]));
    }
    for (let i = 0; i < links.length; i++) {
        results.push({ title: links[i].title, url: links[i].url, snippet: snippets[i] || '' });
    }
    return results;
}

ipcMain.handle('web:search', async (_, query: string) => {
    if (!query || !query.trim()) return { error: 'Empty search query' };
    const cleanQ = query.trim();
    const encoded = encodeURIComponent(cleanQ);
    const isBlocked = (body?: string) => !body || /anomaly-modal|Please complete the following challenge/i.test(body);

    const r1 = await fetchHttpsText(`https://html.duckduckgo.com/html/?q=${encoded}`, 8000);
    let results = !isBlocked(r1.body) ? parseDdgHtmlResults(r1.body!) : [];

    if (results.length === 0) {
        const r2 = await fetchHttpsText(`https://lite.duckduckgo.com/lite/?q=${encoded}`, 8000);
        if (!isBlocked(r2.body)) results = parseDdgHtmlResults(r2.body!);
    }

    // Fallback to parallel StackOverflow + MDN + GitHub + Wikipedia lookups when DDG is blocked/empty
    const shortQ = cleanQ.replace(/\b(how to|tutorial|example|guide|working|simple|create|build)\b/gi, '').replace(/\s+/g, ' ').trim() || cleanQ;
    const shortEnc = encodeURIComponent(shortQ);

    if (results.length === 0) {
        const searchSo = async () => {
            for (const qTry of (shortEnc !== encoded ? [encoded, shortEnc] : [encoded])) {
                const rSo = await fetchHttpsText(`https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&pagesize=5&q=${qTry}&site=stackoverflow`, 7000);
                if (!rSo.body) continue;
                try {
                    const parsed = JSON.parse(rSo.body);
                    if (Array.isArray(parsed?.items) && parsed.items.length > 0) {
                        const topItems = parsed.items.slice(0, 5);
                        const answerMap: Record<number, string> = {};
                        const qIds = topItems.filter((it: any) => it.question_id && (it.answer_count || 0) > 0).slice(0, 2).map((it: any) => it.question_id);
                        if (qIds.length > 0) {
                            const rAns = await fetchHttpsText(`https://api.stackexchange.com/2.3/questions/${qIds.join(';')}/answers?order=desc&sort=votes&pagesize=4&site=stackoverflow&filter=withbody`, 6000);
                            if (rAns.body) {
                                try {
                                    const ansParsed = JSON.parse(rAns.body);
                                    for (const ans of (ansParsed?.items || [])) {
                                        if (ans.question_id && (!answerMap[ans.question_id] || ans.is_accepted) && ans.body) {
                                            answerMap[ans.question_id] = htmlToPlainText(String(ans.body)).slice(0, 500);
                                        }
                                    }
                                } catch {}
                            }
                        }
                        return topItems.map((it: any) => {
                            const ansExcerpt = it.question_id && answerMap[it.question_id] ? `\n   Top Answer: ${answerMap[it.question_id]}` : '';
                            return {
                                title: `[StackOverflow] ${htmlToPlainText(String(it.title || 'Result'))}`,
                                url: String(it.link || ''),
                                snippet: `Score: ${it.score ?? 0}, Answers: ${it.answer_count ?? 0}, Tags: ${(it.tags || []).join(', ')}${ansExcerpt}`
                            };
                        });
                    }
                } catch {}
            }
            return [];
        };
        const searchMdn = async () => {
            const rMdn = await fetchHttpsText(`https://developer.mozilla.org/api/v1/search?q=${shortEnc}&locale=en-US`, 7000);
            if (!rMdn.body) return [];
            try {
                const parsed = JSON.parse(rMdn.body);
                return Array.isArray(parsed?.documents) ? parsed.documents.slice(0, 4).map((d: any) => ({
                    title: `[MDN] ${String(d.title || '')}`,
                    url: `https://developer.mozilla.org${d.mdn_url || ''}`,
                    snippet: String(d.summary || '').slice(0, 220)
                })) : [];
            } catch { return []; }
        };
        const searchGh = async () => {
            const rGh = await fetchHttpsText(`https://api.github.com/search/repositories?q=${shortEnc}&per_page=4`, 7000);
            if (!rGh.body) return [];
            try {
                const parsed = JSON.parse(rGh.body);
                return Array.isArray(parsed?.items) ? parsed.items.slice(0, 4).map((it: any) => ({
                    title: `[GitHub] ${it.full_name}`,
                    url: String(it.html_url || ''),
                    snippet: String(it.description || '').slice(0, 220)
                })) : [];
            } catch { return []; }
        };
        const searchWp = async () => {
            const rWp = await fetchHttpsText(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${shortEnc}&format=json&srlimit=4`, 7000);
            if (!rWp.body) return [];
            try {
                const parsed = JSON.parse(rWp.body);
                return Array.isArray(parsed?.query?.search) ? parsed.query.search.slice(0, 4).map((s: any) => ({
                    title: `[Wikipedia] ${String(s.title || '')}`,
                    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(s.title || '').replace(/ /g, '_'))}`,
                    snippet: htmlToPlainText(String(s.snippet || '')).slice(0, 220)
                })) : [];
            } catch { return []; }
        };
        const [soRes, mdnRes, ghRes, wpRes] = await Promise.all([searchSo(), searchMdn(), searchGh(), searchWp()]);
        results = (soRes.length ? soRes : mdnRes.length ? mdnRes : ghRes.length ? ghRes : wpRes);
    }

    if (results.length === 0 && r1.error) return { error: r1.error };
    return { results };
});

// ── MCP (Model Context Protocol) IPCs ─────────────────────────────────────────
ipcMain.handle('mcp:listTools', async (_event, workspacePath?: string) => {
    return getMcpManager().listAllTools(workspacePath);
});

ipcMain.handle('mcp:callTool', async (_event, params: { workspacePath?: string; serverName: string; toolName: string; args?: Record<string, unknown> }) => {
    return getMcpManager().callTool(params?.workspacePath, params?.serverName || '', params?.toolName || '', params?.args || {});
});

ipcMain.handle('mcp:ensureConfig', async (_event, workspacePath?: string) => {
    return { configPath: getMcpManager().ensureDefaultConfigFile(workspacePath) };
});

// ── App Lifecycle ─────────────────────────────────────────────────────────────
app.whenReady().then(createWindow);
app.on('will-quit', () => { mcpManager?.stopAll(); });
app.on('window-all-closed', () => {
    mcpManager?.stopAll();
    if (process.platform !== 'darwin') app.quit();
});
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
