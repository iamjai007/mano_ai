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
    inputSchema: Record<string, unknown>;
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

class StdioMcpConnection {
    private _proc: ChildProcessWithoutNullStreams | null = null;
    private _buf = '';
    private _stderrTail = '';
    private _nextId = 1;
    private _pending = new Map<number, PendingRpc>();
    private _initialized = false;
    private _starting: Promise<void> | null = null;

    constructor(
        public readonly serverName: string,
        public readonly signature: string,
        private readonly _cfg: McpServerConfig,
        private readonly _cwd?: string
    ) {}

    async ensureStarted(): Promise<void> {
        if (this._proc && this._initialized) return;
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

        this._proc.stderr.on('data', (chunk: Buffer) => {
            this._stderrTail = (this._stderrTail + chunk.toString('utf8')).slice(-1200);
        });

        this._proc.stdout.on('data', (chunk: Buffer) => {
            this._buf += chunk.toString('utf8');
            const lines = this._buf.split('\n');
            this._buf = lines.pop() ?? '';
            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed) continue;
                try {
                    const msg = JSON.parse(trimmed) as { id?: number; result?: unknown; error?: { message?: string } };
                    if (msg.id != null && this._pending.has(msg.id)) {
                        const p = this._pending.get(msg.id)!;
                        this._pending.delete(msg.id);
                        clearTimeout(p.timer);
                        if (msg.error) p.reject(new Error(msg.error.message || 'MCP error'));
                        else p.resolve(msg.result);
                    }
                } catch { /* ignore non-JSON banner lines */ }
            }
        });

        this._proc.on('exit', () => {
            const detail = this._stderrTail.trim();
            const msg = detail
                ? `MCP server "${this.serverName}" exited (${detail.split(/\r?\n/).pop()})`
                : `MCP server "${this.serverName}" exited`;
            for (const [, p] of this._pending) {
                clearTimeout(p.timer);
                p.reject(new Error(msg));
            }
            this._pending.clear();
            this._proc = null;
            this._initialized = false;
        });

        await this.request('initialize', {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'ManoAI', version: '2.0.0' }
        });
        this.notify('notifications/initialized', {});
        this._initialized = true;
    }

    notify(method: string, params: Record<string, unknown>): void {
        if (!this._proc?.stdin) return;
        this._proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
    }

    request(method: string, params: Record<string, unknown>, timeoutMs = 20000): Promise<unknown> {
        if (!this._proc?.stdin) return Promise.reject(new Error(`MCP server "${this.serverName}" not running`));
        const id = this._nextId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this._pending.delete(id);
                reject(new Error(`MCP timeout (${method}) on "${this.serverName}"`));
            }, timeoutMs);
            this._pending.set(id, { resolve, reject, timer });
            this._proc!.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
        });
    }

    stop(): void {
        try { this._proc?.kill(); } catch { /* ignore */ }
        this._proc = null;
        this._initialized = false;
    }
}

export class McpManager {
    private _conns = new Map<string, StdioMcpConnection>();

    constructor(private readonly _userDataDir: string) {}

    getConfigCandidates(workspacePath?: string): string[] {
        const out: string[] = [];
        if (workspacePath) {
            out.push(path.join(workspacePath, '.mano', 'mcp_config.json'));
            out.push(path.join(workspacePath, '.vscode', 'mcp.json'));
        }
        out.push(path.join(this._userDataDir, 'mcp_config.json'));
        return out;
    }

    loadConfig(workspacePath?: string): { path: string; servers: Record<string, McpServerConfig> } {
        const candidates = this.getConfigCandidates(workspacePath);
        for (const p of candidates) {
            if (fs.existsSync(p)) {
                try {
                    const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as { mcpServers?: Record<string, McpServerConfig>; servers?: Record<string, McpServerConfig> };
                    const servers = parsed.mcpServers || parsed.servers || {};
                    return { path: p, servers };
                } catch { /* try next */ }
            }
        }
        const defaultPath = workspacePath
            ? path.join(workspacePath, '.mano', 'mcp_config.json')
            : path.join(this._userDataDir, 'mcp_config.json');
        return { path: defaultPath, servers: {} };
    }

    ensureDefaultConfigFile(workspacePath?: string): string {
        const { path: targetPath } = this.loadConfig(workspacePath);
        if (!fs.existsSync(targetPath)) {
            fs.mkdirSync(path.dirname(targetPath), { recursive: true });
            fs.writeFileSync(targetPath, JSON.stringify({ mcpServers: {} }, null, 2), 'utf8');
        }
        return targetPath;
    }

    private _getConnection(sName: string, cfg: McpServerConfig, workspacePath?: string): StdioMcpConnection {
        const sig = JSON.stringify({ cwd: workspacePath || '', cfg });
        const existing = this._conns.get(sName);
        if (existing && existing.signature === sig) {
            return existing;
        }
        if (existing) {
            existing.stop();
        }
        const fresh = new StdioMcpConnection(sName, sig, cfg, workspacePath);
        this._conns.set(sName, fresh);
        return fresh;
    }

    async listAllTools(workspacePath?: string): Promise<{ configPath: string; servers: string[]; tools: McpToolInfo[]; errors: string[] }> {
        const { path: configPath, servers } = this.loadConfig(workspacePath);
        const serverNames = Object.keys(servers);
        const tools: McpToolInfo[] = [];
        const errors: string[] = [];

        for (const sName of serverNames) {
            try {
                const conn = this._getConnection(sName, servers[sName], workspacePath);
                await conn.ensureStarted();
                const res = (await conn.request('tools/list', {})) as { tools?: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }> };
                for (const t of res?.tools || []) {
                    tools.push({
                        server: sName,
                        name: t.name,
                        description: t.description || '',
                        inputSchema: t.inputSchema || {}
                    });
                }
            } catch (e) {
                errors.push(`${sName}: ${e instanceof Error ? e.message : String(e)}`);
            }
        }
        return { configPath, servers: serverNames, tools, errors };
    }

    async callTool(workspacePath: string | undefined, serverName: string, toolName: string, args: Record<string, unknown>): Promise<{ output?: string; error?: string }> {
        const { servers } = this.loadConfig(workspacePath);
        const cfg = servers[serverName];
        if (!cfg) return { error: `MCP server "${serverName}" is not configured.` };

        try {
            const conn = this._getConnection(serverName, cfg, workspacePath);
            await conn.ensureStarted();
            const res = (await conn.request('tools/call', { name: toolName, arguments: args })) as {
                content?: Array<{ type: string; text?: string }>;
                isError?: boolean;
            };
            const text = (res?.content || []).map(c => c.text || JSON.stringify(c)).join('\n');
            if (res?.isError) return { error: text || 'MCP tool returned error' };
            return { output: text || '(empty MCP result)' };
        } catch (e) {
            return { error: e instanceof Error ? e.message : String(e) };
        }
    }

    stopAll(): void {
        for (const conn of this._conns.values()) conn.stop();
        this._conns.clear();
    }
}
