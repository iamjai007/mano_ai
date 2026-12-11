import * as http from 'http';
import * as https from 'https';
import * as nodeUrl from 'url';
import { ChatMessage, getMessageChars, partitionIntoAtomicBlocks } from './parsers';

export interface ModelCapabilities {
    maxCtx: number;
    supportsTools: boolean;
    supportsVision: boolean;
    supportsThinking: boolean;
}

export interface StreamStats {
    promptEvalCount: number;
    evalCount: number;
    evalDurationNs: number;
    totalDurationNs: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function ollamaJsonRequest(baseUrl: string, endpointPath: string, method: 'GET' | 'POST', payload?: any, timeoutMs = 20000): Promise<any> {
    return new Promise((resolve) => {
        try {
            const parsed = new nodeUrl.URL(endpointPath, baseUrl);
            const lib = parsed.protocol === 'https:' ? https : http;
            const bodyStr = payload != null ? JSON.stringify(payload) : '';
            const headers: Record<string, string | number> = {};
            if (payload != null) {
                headers['Content-Type'] = 'application/json';
                headers['Content-Length'] = Buffer.byteLength(bodyStr);
            }
            const req = lib.request(
                {
                    hostname: parsed.hostname,
                    port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
                    path: parsed.pathname + parsed.search,
                    method,
                    headers
                },
                (res) => {
                    let data = '';
                    res.on('data', (c: Buffer) => { data += c.toString(); });
                    res.on('end', () => {
                        try { resolve(JSON.parse(data)); }
                        catch { resolve(res.statusCode && res.statusCode >= 400 ? { error: `HTTP ${res.statusCode}` } : { raw: data }); }
                    });
                }
            );
            req.on('error', (e: Error) => resolve({ error: e.message }));
            req.setTimeout(timeoutMs, () => { req.destroy(); resolve({ error: 'Request timed out' }); });
            if (payload != null) req.write(bodyStr);
            req.end();
        } catch (e) {
            resolve({ error: e instanceof Error ? e.message : String(e) });
        }
    });
}

export async function probeModelCapabilities(baseUrl: string, model: string): Promise<ModelCapabilities | null> {
    if (!model) return null;
    const info = await ollamaJsonRequest(baseUrl, '/api/show', 'POST', { model, verbose: false }, 10000);
    if (!info || info.error) return null;
    let maxCtx = 32768;
    if (info.model_info && typeof info.model_info === 'object') {
        for (const [k, v] of Object.entries(info.model_info)) {
            if (k.endsWith('.context_length') && typeof v === 'number' && v > 0) {
                maxCtx = v;
                break;
            }
        }
    }
    const caps: string[] = Array.isArray(info.capabilities) ? info.capabilities : [];
    const template = String(info.template || '');
    return {
        maxCtx,
        supportsTools: caps.includes('tools') || /tool_calls|\.Tools/i.test(template),
        supportsVision: caps.includes('vision') || /vision|clip|llava|vl/i.test(model),
        supportsThinking: caps.includes('thinking') || /think|<think>/i.test(template) || /r1|qwq|qwen3/i.test(model)
    };
}

export async function listOllamaModels(baseUrl: string): Promise<string[]> {
    const res = await ollamaJsonRequest(baseUrl, '/api/tags', 'GET', undefined, 6000);
    if (res && Array.isArray(res.models)) {
        return res.models.map((m: { name: string }) => m.name).filter(Boolean);
    }
    return [];
}

export async function streamOllamaChat(
    baseUrl: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: any,
    handlers: {
        onChunk: (token: string) => void;
        onThinking?: (token: string) => void;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        onToolCalls?: (calls: any[]) => void;
        onDone?: (stats: StreamStats) => void;
    },
    abortSignal?: AbortSignal
): Promise<{ aborted?: boolean; error?: string }> {
    return new Promise((resolve) => {
        let settled = false;
        const finish = (v: { aborted?: boolean; error?: string }) => {
            if (!settled) { settled = true; resolve(v); }
        };

        try {
            const parsed = new nodeUrl.URL('/api/chat', baseUrl);
            const lib = parsed.protocol === 'https:' ? https : http;
            const bodyStr = JSON.stringify({ ...body, stream: true });

            const req = lib.request(
                {
                    hostname: parsed.hostname,
                    port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
                    path: parsed.pathname,
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) }
                },
                (res) => {
                    if (res.statusCode && res.statusCode >= 400) {
                        let errBody = '';
                        res.on('data', (c: Buffer) => { errBody += c.toString(); });
                        res.on('end', () => finish({ error: `HTTP ${res.statusCode}: ${errBody.slice(0, 220)}` }));
                        return;
                    }

                    const dispatchLine = (line: string) => {
                        if (!line.trim() || abortSignal?.aborted) return;
                        try {
                            const j = JSON.parse(line);
                            const msg = j?.message;
                            if (msg?.thinking) handlers.onThinking?.(msg.thinking);
                            if (msg?.content) handlers.onChunk(msg.content);
                            if (msg?.tool_calls && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
                                handlers.onToolCalls?.(msg.tool_calls);
                            }
                            if (j?.done) {
                                handlers.onDone?.({
                                    promptEvalCount: j.prompt_eval_count || 0,
                                    evalCount: j.eval_count || 0,
                                    evalDurationNs: j.eval_duration || 0,
                                    totalDurationNs: j.total_duration || 0
                                });
                            }
                        } catch { /* ignore partial lines */ }
                    };

                    let buf = '';
                    res.on('data', (chunk: Buffer) => {
                        if (abortSignal?.aborted) return;
                        buf += chunk.toString();
                        const lines = buf.split('\n');
                        buf = lines.pop() ?? '';
                        for (const l of lines) dispatchLine(l);
                    });

                    res.on('end', () => {
                        if (abortSignal?.aborted) { finish({ aborted: true }); return; }
                        if (buf.trim()) dispatchLine(buf.trim());
                        finish({});
                    });

                    res.on('error', (e: Error) => {
                        finish(abortSignal?.aborted ? { aborted: true } : { error: e.message });
                    });
                }
            );

            if (abortSignal) {
                if (abortSignal.aborted) {
                    req.destroy();
                    finish({ aborted: true });
                    return;
                }
                abortSignal.addEventListener('abort', () => {
                    try { req.destroy(); } catch { /* ignore */ }
                    finish({ aborted: true });
                }, { once: true });
            }

            req.on('error', (e: Error) => {
                finish(abortSignal?.aborted ? { aborted: true } : { error: e.message });
            });
            req.write(bodyStr);
            req.end();
        } catch (e) {
            finish({ error: e instanceof Error ? e.message : String(e) });
        }
    });
}

export async function pullOllamaModel(
    baseUrl: string,
    modelName: string,
    onProgress: (status: string, pct?: number) => void
): Promise<{ success?: boolean; error?: string }> {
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
                                const pct = msg.total && msg.completed ? Math.round((msg.completed / msg.total) * 100) : undefined;
                                onProgress(msg.status || 'pulling', pct);
                                if (msg.error) resolve({ error: msg.error });
                            } catch { /* ignore */ }
                        }
                    });
                    res.on('end', () => resolve({ success: true }));
                }
            );
            req.on('error', (e: Error) => resolve({ error: e.message }));
            req.write(bodyStr);
            req.end();
        } catch (e) {
            resolve({ error: e instanceof Error ? e.message : String(e) });
        }
    });
}

export async function rollingCompactHistory(params: {
    chatHistory: ChatMessage[];
    rollingSummary: string;
    numCtx: number;
    baseUrl: string;
    model: string;
    force?: boolean;
}): Promise<{ compacted: boolean; chatHistory: ChatMessage[]; rollingSummary: string }> {
    const { chatHistory, rollingSummary, numCtx, baseUrl, model, force } = params;
    if (!Array.isArray(chatHistory) || chatHistory.length < 6) {
        return { compacted: false, chatHistory, rollingSummary };
    }
    const charBudget = Math.floor((numCtx || 32768) * 3.5);
    const totalChars = chatHistory.reduce((s, m) => s + getMessageChars(m), 0);
    if (!force && totalChars < charBudget * 0.68) {
        return { compacted: false, chatHistory, rollingSummary };
    }

    const blocks = partitionIntoAtomicBlocks(chatHistory);
    if (blocks.length <= 4) return { compacted: false, chatHistory, rollingSummary };

    const blockChars = (b: ChatMessage[]) => b.reduce((s, m) => s + getMessageChars(m), 0);
    const headBlock = blocks[0];
    const tailBudget = Math.floor(charBudget * 0.4);
    const keptTail: ChatMessage[][] = [];
    let tailUsed = 0;
    for (let j = blocks.length - 1; j >= 1; j--) {
        const sz = blockChars(blocks[j]);
        if (keptTail.length === 0 || tailUsed + sz <= tailBudget) {
            keptTail.unshift(blocks[j]);
            tailUsed += sz;
        } else {
            break;
        }
    }

    const middleEnd = blocks.length - keptTail.length;
    if (middleEnd <= 1) return { compacted: false, chatHistory, rollingSummary };

    const middleFlat = blocks.slice(1, middleEnd).flat();
    const transcript = middleFlat
        .map(m => `${m.role.toUpperCase()}: ${(m.content || '').slice(0, 1200)}`)
        .join('\n---\n')
        .slice(0, 18000);

    let nextSummary = '';
    try {
        const res = await ollamaJsonRequest(
            baseUrl,
            '/api/chat',
            'POST',
            {
                model,
                stream: false,
                messages: [{
                    role: 'user',
                    content: `Summarize these coding turns into concise technical session memory (active requirements, modified files/symbols, commands run, next step).\n${rollingSummary ? `PRIOR MEMORY:\n${rollingSummary}\n\n` : ''}TURNS:\n${transcript}`
                }],
                options: { num_ctx: Math.min(numCtx || 32768, 32768), num_predict: 2048, temperature: 0.1 }
            },
            120000
        );
        nextSummary = res?.message?.content?.trim() || '';
    } catch { /* fallback below */ }

    if (!nextSummary) {
        nextSummary = (rollingSummary ? rollingSummary + '\n' : '') + `[Compacted ${middleFlat.length} earlier messages cleanly.]`;
    }

    return {
        compacted: true,
        rollingSummary: nextSummary,
        chatHistory: [
            ...headBlock,
            { role: 'user', content: `[COMPACTED SESSION MEMORY]\n${nextSummary}` },
            ...keptTail.flat()
        ]
    };
}
