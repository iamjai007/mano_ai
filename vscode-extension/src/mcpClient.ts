import * as fs from 'fs';
import * as path from 'path';
import { spawn, ChildProcessWithoutNullStreams } from 'child_process';

export interface McpServerConfig {
    command: string;
    args?: string[];
    env?: Record<string, string>;
}

export interface McpToolInfo {
    server: string;
    name: string;
    description: string;
}

interface PendingRpc {
    resolve: (val: unknown) => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
}

function resolveSpawnTarget(command: string, args: string[]): { cmd: string; args: string[]; verbatim?: boolean } {
    if (process.platform !== 'win32') return { cmd: command, args };

    let resolved = command;
    if (!path.isAbsolute(command) && !command.includes('\\') && !command.includes('/')) {
        const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
        const exts = path.extname(command) ? [''] : ['.exe', '.cmd', '.bat', '.com'];
        outer: for (const dir of pathDirs) {
            for (const ext of exts) {
                const candidate = path.join(dir, command + ext);
                if (fs.existsSync(candidate)) {
                    resolved = candidate;
                    break outer;
                }
            }
        }
    }

    if (/\.(cmd|bat)$/i.test(resolved)) {
        const q = (s: string) => (/[\s"&|<>^]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);
        const cmdLine = [resolved, ...args].map(q).join(' ');
        return { cmd: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${cmdLine}"`], verbatim: true };
    }
    return { cmd: resolved, args };
}

class StdioMcpConn {
    private _proc: ChildProcessWithoutNullStreams | null = null;
    private _buf = '';
    private _stderrTail = '';
    private _nextId = 1;
    private _pending = new Map<number, PendingRpc>();
    private _ready = false;
    private _starting: Promise<void> | null = null;

    constructor(
        public readonly name: string,
        public readonly signature: string,
        private readonly _cfg: McpServerConfig,
        private readonly _cwd?: string
    ) {}

    async ensureStarted(): Promise<void> {
        if (this._proc && this._ready) return;
        if (this._starting) return this._starting;
        this._starting = this._startInternal().finally(() => {
            this._starting = null;
        });
        return this._starting;
    }

    private async _startInternal(): Promise<void> {
        const env: NodeJS.ProcessEnv = { ...process.env, ...(this._cfg.env || {}) };
        delete env.ELECTRON_RUN_AS_NODE;
        this._stderrTail = '';
        this._buf = '';
        const target = resolveSpawnTarget(this._cfg.command, this._cfg.args || []);
        this._proc = spawn(target.cmd, target.args, {
            cwd: this._cwd || process.cwd(),
            env,
            shell: false,
            windowsHide: true,
            ...(target.verbatim ? { windowsVerbatimArguments: true } : {})
        });
        this._proc.stderr.on('data', (d: Buffer) => {
            this._stderrTail = (this._stderrTail + d.toString('utf8')).slice(-1200);
        });
        this._proc.stdout.on('data', (d: Buffer) => {
            this._buf += d.toString('utf8');
            const lines = this._buf.split('\n');
            this._buf = lines.pop() ?? '';
            for (const line of lines) {
                const t = line.trim();
                if (!t) continue;
                try {
                    const msg = JSON.parse(t) as { id?: number; result?: unknown; error?: { message?: string } };
                    if (msg.id != null && this._pending.has(msg.id)) {
                        const p = this._pending.get(msg.id)!;
                        this._pending.delete(msg.id);
                        clearTimeout(p.timer);
                        if (msg.error) p.reject(new Error(msg.error.message || 'MCP error'));
                        else p.resolve(msg.result);
                    }
                } catch { /* ignore */ }
            }
        });
        this._proc.on('exit', () => {
            const detail = this._stderrTail.trim();
            const msg = detail ? `MCP exited (${detail.split(/\r?\n/).pop()})` : 'MCP exited';
            for (const [, p] of this._pending) { clearTimeout(p.timer); p.reject(new Error(msg)); }
            this._pending.clear();
            this._proc = null;
            this._ready = false;
        });
        await this.request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'ManoAI-VSCode', version: '1.0.0' } });
        this._proc?.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');
        this._ready = true;
    }

    request(method: string, params: Record<string, unknown>, timeoutMs = 20000): Promise<unknown> {
        if (!this._proc?.stdin) return Promise.reject(new Error('MCP not running'));
        const id = this._nextId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => { this._pending.delete(id); reject(new Error(`Timeout: ${method}`)); }, timeoutMs);
            this._pending.set(id, { resolve, reject, timer });
            this._proc!.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
        });
    }

    stop(): void {
        try { this._proc?.kill(); } catch { /* ignore */ }
        this._proc = null;
        this._ready = false;
    }
}

const conns = new Map<string, StdioMcpConn>();

function getConn(sName: string, cfg: McpServerConfig, cwd?: string): StdioMcpConn {
    const sig = JSON.stringify({ cwd: cwd || '', cfg });
    const existing = conns.get(sName);
    if (existing && existing.signature === sig) return existing;
    if (existing) existing.stop();
    const fresh = new StdioMcpConn(sName, sig, cfg, cwd);
    conns.set(sName, fresh);
    return fresh;
}

function readMcpServers(root?: string, storagePath?: string): Record<string, McpServerConfig> {
    const paths = [
        ...(root ? [path.join(root, '.mano', 'mcp_config.json'), path.join(root, '.vscode', 'mcp.json')] : []),
        ...(storagePath ? [path.join(storagePath, 'mcp_config.json')] : [])
    ];
    for (const p of paths) {
        if (fs.existsSync(p)) {
            try {
                const raw = JSON.parse(fs.readFileSync(p, 'utf8')) as { mcpServers?: Record<string, McpServerConfig>; servers?: Record<string, McpServerConfig> };
                return raw.mcpServers || raw.servers || {};
            } catch { /* ignore */ }
        }
    }
    return {};
}

export async function listMcpTools(root?: string, storagePath?: string): Promise<McpToolInfo[]> {
    const servers = readMcpServers(root, storagePath);
    const out: McpToolInfo[] = [];
    for (const [sName, cfg] of Object.entries(servers)) {
        try {
            const conn = getConn(sName, cfg, root);
            await conn.ensureStarted();
            const res = (await conn.request('tools/list', {})) as { tools?: Array<{ name: string; description?: string }> };
            for (const t of res?.tools || []) out.push({ server: sName, name: t.name, description: t.description || '' });
        } catch { /* skip offline server */ }
    }
    return out;
}

export async function callMcpTool(root: string | undefined, storagePath: string, serverName: string, toolName: string, args: Record<string, unknown>): Promise<{ output?: string; error?: string }> {
    const servers = readMcpServers(root, storagePath);
    const cfg = servers[serverName];
    if (!cfg) return { error: `MCP server "${serverName}" not configured in .mano/mcp_config.json` };
    try {
        const conn = getConn(serverName, cfg, root);
        await conn.ensureStarted();
        const res = (await conn.request('tools/call', { name: toolName, arguments: args })) as { content?: Array<{ text?: string }>; isError?: boolean };
        const txt = (res?.content || []).map(c => c.text || JSON.stringify(c)).join('\n');
        return res?.isError ? { error: txt } : { output: txt || '(empty)' };
    } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
    }
}

export function stopAllMcp(): void {
    for (const c of conns.values()) c.stop();
    conns.clear();
}
