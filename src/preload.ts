import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron';

type Callback = (...args: any[]) => void;
type Unsubscribe = () => void;

function on(channel: string, cb: Callback): Unsubscribe {
    const wrapper = (_event: IpcRendererEvent, ...args: any[]) => cb(...args);
    ipcRenderer.on(channel, wrapper);
    return () => ipcRenderer.removeListener(channel, wrapper);
}

contextBridge.exposeInMainWorld('manoApi', {
    // ── Window ────────────────────────────────────────────────────────────────
    minimize: (): Promise<void> => ipcRenderer.invoke('win:minimize'),
    maximize: (): Promise<void> => ipcRenderer.invoke('win:maximize'),
    close: (): Promise<void> => ipcRenderer.invoke('win:close'),
    onWinState: (cb: Callback): Unsubscribe => on('win:state', cb),

    // ── Dialog & Workspace ────────────────────────────────────────────────────
    openFolder: (): Promise<string | null> => ipcRenderer.invoke('dialog:openFolder'),
    ensureDefaultWorkspace: (): Promise<{ path?: string; error?: string }> =>
        ipcRenderer.invoke('app:ensureDefaultWorkspace'),
    getRulesAndWorkflows: (workspacePath: string): Promise<{ rules: { name: string; content: string }[]; workflows: { name: string; content: string }[] }> =>
        ipcRenderer.invoke('workspace:getRulesAndWorkflows', workspacePath),

    // ── File System ───────────────────────────────────────────────────────────
    readDir: (p: string): Promise<{ entries?: { name: string; isDir: boolean; path: string }[]; error?: string }> =>
        ipcRenderer.invoke('fs:readDir', p),
    readFile: (p: string, opts?: { agentMode?: boolean; startLine?: number; endLine?: number } | number, endLine?: number): Promise<{ content?: string; totalLines?: number; error?: string }> =>
        ipcRenderer.invoke('fs:readFile', p, opts, endLine),
    writeFile: (p: string, content: string): Promise<{ success?: boolean; error?: string }> =>
        ipcRenderer.invoke('fs:writeFile', p, content),
    createDir: (p: string): Promise<{ success?: boolean; error?: string }> =>
        ipcRenderer.invoke('fs:createDir', p),
    deletePath: (p: string): Promise<{ success?: boolean; error?: string }> =>
        ipcRenderer.invoke('fs:delete', p),
    renamePath: (oldP: string, newP: string): Promise<{ success?: boolean; error?: string }> =>
        ipcRenderer.invoke('fs:rename', oldP, newP),
    searchFiles: (query: string, workspacePath: string, opts?: { isRegex?: boolean; caseSensitive?: boolean; includes?: string }): Promise<{ results: { file: string; line: number; text: string }[] }> =>
        ipcRenderer.invoke('fs:search', query, workspacePath, opts),
    findFiles: (workspacePath: string, pattern: string): Promise<{ files: string[] }> =>
        ipcRenderer.invoke('fs:findFiles', workspacePath, pattern),
    getOutline: (filePath: string): Promise<{ totalLines?: number; symbols?: { line: number; kind: string; name: string }[]; error?: string }> =>
        ipcRenderer.invoke('fs:outline', filePath),
    getRepoMap: (workspacePath: string, maxFiles?: number): Promise<{ map?: string; filesCount?: number; error?: string }> =>
        ipcRenderer.invoke('fs:repoMap', workspacePath, maxFiles),
    replaceInFiles: (workspacePath: string, query: string, replacement: string, opts?: { isRegex?: boolean; caseSensitive?: boolean; includes?: string }): Promise<{ replacements?: number; filesChanged?: number; files?: string[]; error?: string }> =>
        ipcRenderer.invoke('fs:replaceInFiles', workspacePath, query, replacement, opts),
    searchCodebase: (workspacePath: string, query: string, topK?: number): Promise<{ results: { file: string; startLine: number; endLine: number; snippet: string; score: number }[] }> =>
        ipcRenderer.invoke('search:codebase', workspacePath, query, topK),
    spillLog: (content: string, label: string): Promise<{ logPath?: string; error?: string }> =>
        ipcRenderer.invoke('fs:spillLog', content, label),
    fetchUrl: (url: string): Promise<{ content?: string; error?: string }> =>
        ipcRenderer.invoke('fs:fetchUrl', url),
    searchWeb: (query: string): Promise<{ results?: { title: string; url: string; snippet: string }[]; error?: string }> =>
        ipcRenderer.invoke('web:search', query),

    // ── Git ───────────────────────────────────────────────────────────────────
    getGitBranch: (workspacePath: string): Promise<{ branch: string | null }> =>
        ipcRenderer.invoke('git:branch', workspacePath),
    gitExec: (workspacePath: string, args: string[]): Promise<{ output?: string; error?: string; success?: boolean }> =>
        ipcRenderer.invoke('git:exec', workspacePath, args),

    // ── Shell (Sync & Streaming Async / Daemons) ──────────────────────────────
    executeCommand: (cmd: string, cwd?: string): Promise<{ success: boolean; output: string; exitCode?: number }> =>
        ipcRenderer.invoke('shell:execute', cmd, cwd),
    spawnCommand: (payload: { command: string; cwd?: string; waitMs?: number; isDaemon?: boolean; termId?: string }): Promise<any> =>
        ipcRenderer.invoke('shell:spawn', payload),
    commandStatus: (commandId: string, tailChars?: number): Promise<any> =>
        ipcRenderer.invoke('shell:status', commandId, tailChars),
    sendCommandInput: (commandId: string, input: string): Promise<any> =>
        ipcRenderer.invoke('shell:sendInput', commandId, input),
    killCommand: (commandId: string): Promise<any> =>
        ipcRenderer.invoke('shell:kill', commandId),
    onShellData: (cb: (data: { commandId: string; text: string; stream: string }) => void): Unsubscribe =>
        on('shell:data', cb),
    onShellExit: (cb: (data: { commandId: string; exitCode: number }) => void): Unsubscribe =>
        on('shell:exit', cb),

    // ── Settings ──────────────────────────────────────────────────────────────
    getSettings: (): Promise<any> => ipcRenderer.invoke('settings:get'),
    saveSettings: (s: any): Promise<{ success?: boolean; error?: string }> =>
        ipcRenderer.invoke('settings:save', s),

    // ── Multi-Session & Chat Persistence ──────────────────────────────────────
    listSessions: (workspacePath: string): Promise<{ activeSessionId: string; sessions: { id: string; title: string; updatedAt: number }[] }> =>
        ipcRenderer.invoke('sessions:list', workspacePath),
    createSession: (workspacePath: string, title?: string): Promise<any> =>
        ipcRenderer.invoke('sessions:create', workspacePath, title),
    loadSession: (workspacePath: string, sessionId: string): Promise<any> =>
        ipcRenderer.invoke('sessions:load', workspacePath, sessionId),
    saveSession: (workspacePath: string, sessionId: string, data: any): Promise<any> =>
        ipcRenderer.invoke('sessions:save', workspacePath, sessionId, data),
    deleteSession: (workspacePath: string, sessionId: string): Promise<any> =>
        ipcRenderer.invoke('sessions:delete', workspacePath, sessionId),
    getChatHistory: (workspacePath: string): Promise<{ uiItems: any[]; chatHistory: any[]; rollingSummary?: string }> =>
        ipcRenderer.invoke('chat:getHistory', workspacePath),
    saveChatHistory: (workspacePath: string, data: any): Promise<{ success?: boolean; error?: string }> =>
        ipcRenderer.invoke('chat:saveHistory', workspacePath, data),
    clearChatHistory: (workspacePath: string): Promise<{ success?: boolean; error?: string }> =>
        ipcRenderer.invoke('chat:clearHistory', workspacePath),

    // ── Checkpoints & Artifacts ───────────────────────────────────────────────
    snapshotCheckpoint: (workspacePath: string, turnId: string, filePaths: string[]): Promise<any> =>
        ipcRenderer.invoke('checkpoint:snapshot', workspacePath, turnId, filePaths),
    restoreCheckpoint: (workspacePath: string, turnId: string, onlyFilePath?: string): Promise<any> =>
        ipcRenderer.invoke('checkpoint:restore', workspacePath, turnId, onlyFilePath),
    getCheckpointOriginal: (workspacePath: string, turnId: string, filePath: string): Promise<{ existed?: boolean; content?: string; error?: string }> =>
        ipcRenderer.invoke('checkpoint:getOriginal', workspacePath, turnId, filePath),
    saveArtifact: (workspacePath: string, sessionId: string, filename: string, content: string): Promise<{ success?: boolean; path?: string; error?: string }> =>
        ipcRenderer.invoke('artifact:save', workspacePath, sessionId, filename, content),

    // ── Ollama & Cloud AI ─────────────────────────────────────────────────────
    ollamaChat: (payload: { baseUrl: string; body: any; cloudSettings?: any }): Promise<{ success?: boolean; error?: string; statusCode?: number; aborted?: boolean }> =>
        ipcRenderer.invoke('ollama:chat', payload),
    ollamaChatOnce: (payload: { baseUrl: string; body: any; cloudSettings?: any }): Promise<any> =>
        ipcRenderer.invoke('ollama:chatOnce', payload),
    cloudListModels: (settings?: any): Promise<any[]> =>
        ipcRenderer.invoke('cloud:listModels', settings),
    ollamaGenerate: (payload: { baseUrl: string; body: any }): Promise<any> =>
        ipcRenderer.invoke('ollama:generate', payload),
    ollamaAbort: (): Promise<{ aborted: boolean }> => ipcRenderer.invoke('ollama:abort'),
    ollamaTags: (url: string): Promise<{ models?: { name: string }[]; error?: string }> =>
        ipcRenderer.invoke('ollama:tags', url),
    ollamaShow: (ollamaUrl: string, model: string): Promise<any> =>
        ipcRenderer.invoke('ollama:show', ollamaUrl, model),
    ollamaPs: (url: string): Promise<any> =>
        ipcRenderer.invoke('ollama:ps', url),
    ollamaPull: (baseUrl: string, modelName: string): Promise<{ success?: boolean; error?: string }> =>
        ipcRenderer.invoke('ollama:pull', baseUrl, modelName),

    // ── Ollama stream events ──────────────────────────────────────────────────
    onChunk: (cb: (token: string) => void): Unsubscribe => on('ollama:chunk', cb),
    onToolCalls: (cb: (calls: any[]) => void): Unsubscribe => on('ollama:toolcalls', cb),
    onDone: (cb: (stats?: { promptEvalCount: number; evalCount: number; evalDurationNs: number; totalDurationNs: number }) => void): Unsubscribe => on('ollama:done', cb),
    onAborted: (cb: () => void): Unsubscribe => on('ollama:aborted', cb),
    onThinking: (cb: (text: string) => void): Unsubscribe => on('ollama:thinking', cb),
    onPullProgress: (cb: (msg: any) => void): Unsubscribe => on('ollama:pullProgress', cb),

    // ── MCP (Model Context Protocol) ──────────────────────────────────────────
    mcpListTools: (workspacePath?: string): Promise<{ configPath: string; servers: string[]; tools: any[]; errors: string[] }> =>
        ipcRenderer.invoke('mcp:listTools', workspacePath),
    mcpCallTool: (params: { workspacePath?: string; serverName: string; toolName: string; args?: Record<string, unknown> }): Promise<{ output?: string; error?: string }> =>
        ipcRenderer.invoke('mcp:callTool', params),
    mcpEnsureConfig: (workspacePath?: string): Promise<{ configPath: string }> =>
        ipcRenderer.invoke('mcp:ensureConfig', workspacePath),
});
