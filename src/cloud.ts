import * as http from 'http';
import * as https from 'https';
import * as nodeUrl from 'url';

export const httpKeepAliveAgent = new http.Agent({ keepAlive: true, maxSockets: 16, keepAliveMsecs: 30000 });
export const httpsKeepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 16, keepAliveMsecs: 30000 });

export interface CloudSettings {
    cloudGeminiKey?: string;
    cloudGroqKey?: string;
    cloudOpenRouterKey?: string;
    cloudCustomUrl?: string;
    cloudCustomKey?: string;
    cloudCustomModel?: string;
}

export interface CloudModelDescriptor {
    id: string;
    label: string;
    provider: 'gemini' | 'groq' | 'openrouter' | 'custom';
    model: string;
    maxCtx: number;
    supportsVision: boolean;
    supportsThinking: boolean;
    configured: boolean;
}

export interface CloudTarget {
    provider: 'gemini' | 'groq' | 'openrouter' | 'custom';
    endpointUrl: string;
    apiKey: string;
    model: string;
    extraHeaders?: Record<string, string>;
}

export const CLOUD_CATALOG: Array<{
    id: string;
    label: string;
    provider: 'gemini' | 'groq' | 'openrouter';
    model: string;
    maxCtx: number;
    supportsVision: boolean;
    supportsThinking: boolean;
}> = [
    {
        id: 'cloud:gemini:gemini-2.5-flash',
        label: 'Gemini 2.5 Flash (Free API · 1M Ctx)',
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        maxCtx: 1000000,
        supportsVision: true,
        supportsThinking: true
    },
    {
        id: 'cloud:gemini:gemini-2.5-pro',
        label: 'Gemini 2.5 Pro (Deep Reasoning)',
        provider: 'gemini',
        model: 'gemini-2.5-pro',
        maxCtx: 1000000,
        supportsVision: true,
        supportsThinking: true
    },
    {
        id: 'cloud:groq:openai/gpt-oss-120b',
        label: 'Groq GPT-OSS 120B (Free API · Ultra Fast)',
        provider: 'groq',
        model: 'openai/gpt-oss-120b',
        maxCtx: 131072,
        supportsVision: false,
        supportsThinking: true
    },
    {
        id: 'cloud:groq:qwen/qwen3-32b',
        label: 'Groq Qwen3 32B (Free API)',
        provider: 'groq',
        model: 'qwen/qwen3-32b',
        maxCtx: 131072,
        supportsVision: false,
        supportsThinking: true
    },
    {
        id: 'cloud:openrouter:openrouter/free',
        label: 'OpenRouter Free Auto (Best :free Model)',
        provider: 'openrouter',
        model: 'openrouter/free',
        maxCtx: 131072,
        supportsVision: false,
        supportsThinking: true
    },
    {
        id: 'cloud:openrouter:qwen/qwen3-coder:free',
        label: 'OpenRouter Qwen3 Coder (:free)',
        provider: 'openrouter',
        model: 'qwen/qwen3-coder:free',
        maxCtx: 131072,
        supportsVision: false,
        supportsThinking: false
    }
];

export function isCloudModel(modelId?: string): boolean {
    return typeof modelId === 'string' && modelId.startsWith('cloud:');
}

export function listCloudModels(settings: CloudSettings): CloudModelDescriptor[] {
    const gemOk = Boolean(settings?.cloudGeminiKey?.trim());
    const groqOk = Boolean(settings?.cloudGroqKey?.trim());
    const orOk = Boolean(settings?.cloudOpenRouterKey?.trim());
    const customOk = Boolean(settings?.cloudCustomUrl?.trim() && settings?.cloudCustomModel?.trim());

    const list: CloudModelDescriptor[] = CLOUD_CATALOG.map((item) => ({
        ...item,
        configured: item.provider === 'gemini' ? gemOk : (item.provider === 'groq' ? groqOk : orOk)
    }));

    if (customOk) {
        list.push({
            id: `cloud:custom:${settings.cloudCustomModel!.trim()}`,
            label: `Custom: ${settings.cloudCustomModel!.trim()}`,
            provider: 'custom',
            model: settings.cloudCustomModel!.trim(),
            maxCtx: 131072,
            supportsVision: false,
            supportsThinking: true,
            configured: true
        });
    }
    return list;
}

export function resolveCloudTarget(modelId: string, settings: CloudSettings): { target?: CloudTarget; error?: string } {
    if (!isCloudModel(modelId)) {
        return { error: `Not a cloud model ID: ${modelId}` };
    }
    const parts = modelId.split(':');
    const provider = (parts[1] || '') as CloudTarget['provider'];
    const model = parts.slice(2).join(':').trim();

    if (provider === 'gemini') {
        const key = settings?.cloudGeminiKey?.trim() || '';
        if (!key) return { error: 'Google Gemini API key missing. Add a free key from aistudio.google.com in Settings.' };
        return {
            target: {
                provider: 'gemini',
                endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
                apiKey: key,
                model: model || 'gemini-2.5-flash'
            }
        };
    }

    if (provider === 'groq') {
        const key = settings?.cloudGroqKey?.trim() || '';
        if (!key) return { error: 'Groq API key missing. Add a free key from console.groq.com in Settings.' };
        return {
            target: {
                provider: 'groq',
                endpointUrl: 'https://api.groq.com/openai/v1/chat/completions',
                apiKey: key,
                model: model || 'openai/gpt-oss-120b'
            }
        };
    }

    if (provider === 'openrouter') {
        const key = settings?.cloudOpenRouterKey?.trim() || '';
        if (!key) return { error: 'OpenRouter API key missing. Add a free key from openrouter.ai in Settings.' };
        return {
            target: {
                provider: 'openrouter',
                endpointUrl: 'https://openrouter.ai/api/v1/chat/completions',
                apiKey: key,
                model: model || 'openrouter/free',
                extraHeaders: {
                    'HTTP-Referer': 'https://github.com/iamjai007/mano_ai',
                    'X-Title': 'Mano AI'
                }
            }
        };
    }

    if (provider === 'custom') {
        const rawUrl = (settings?.cloudCustomUrl || '').trim().replace(/\/+$/, '');
        const key = (settings?.cloudCustomKey || '').trim();
        const customModel = model || (settings?.cloudCustomModel || '').trim();
        if (!rawUrl || !customModel) {
            return { error: 'Custom Cloud URL and Model ID must be configured in Settings.' };
        }
        const endpointUrl = rawUrl.endsWith('/chat/completions') ? rawUrl : `${rawUrl}/chat/completions`;
        return {
            target: {
                provider: 'custom',
                endpointUrl,
                apiKey: key,
                model: customModel
            }
        };
    }

    return { error: `Unknown cloud provider: ${provider}` };
}

export function safeJsonParseArgs(raw: string): Record<string, any> {
    if (!raw || typeof raw !== 'string') return {};
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        const trimmed = raw.trim();
        const end = trimmed.lastIndexOf('}');
        if (end > 0) {
            try {
                const parsed = JSON.parse(trimmed.slice(0, end + 1));
                return parsed && typeof parsed === 'object' ? parsed : {};
            } catch { /* fall through */ }
        }
        return {};
    }
}

export function toOpenAiMessages(ollamaMessages: any[]): any[] {
    const out: any[] = [];
    const callIdsQueue: string[] = [];
    let syntheticSeq = 1;

    for (const m of ollamaMessages || []) {
        if (!m || !m.role) continue;

        if (m.role === 'assistant') {
            const assistantMsg: any = { role: 'assistant', content: m.content || '' };
            if (Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
                assistantMsg.tool_calls = m.tool_calls.map((tc: any, idx: number) => {
                    const id = String(tc.id || `call_mano_${syntheticSeq++}_${idx}`);
                    callIdsQueue.push(id);
                    const fnName = String(tc.function?.name || tc.name || '');
                    const rawArgs = tc.function?.arguments ?? tc.arguments ?? {};
                    const argsStr = typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs);
                    return {
                        id,
                        type: 'function',
                        function: { name: fnName, arguments: argsStr }
                    };
                });
                if (!assistantMsg.content) assistantMsg.content = null;
            }
            out.push(assistantMsg);
            continue;
        }

        if (m.role === 'tool') {
            const callId = m.tool_call_id || callIdsQueue.shift() || `call_mano_orphan_${syntheticSeq++}`;
            out.push({
                role: 'tool',
                tool_call_id: String(callId),
                ...(m.tool_name ? { name: String(m.tool_name) } : {}),
                content: String(m.content || '')
            });
            continue;
        }

        if (Array.isArray(m.images) && m.images.length > 0) {
            const parts: any[] = [];
            if (m.content) parts.push({ type: 'text', text: String(m.content) });
            for (const b64 of m.images) {
                parts.push({ type: 'image_url', image_url: { url: `data:image/png;base64,${b64}` } });
            }
            out.push({ role: m.role, content: parts });
            continue;
        }

        out.push({ role: m.role, content: String(m.content || '') });
    }
    return out;
}

export class OpenAiSseAccumulator {
    private toolMap = new Map<number, { id: string; name: string; argsRaw: string }>();

    ingestChunk(
        parsed: any,
        callbacks: {
            onChunk?: (t: string) => void;
            onThinking?: (t: string) => void;
            onUsage?: (usage: { promptEvalCount: number; evalCount: number }) => void;
        }
    ): void {
        if (!parsed || typeof parsed !== 'object') return;
        const choice = Array.isArray(parsed.choices) ? parsed.choices[0] : null;
        const delta = choice?.delta;
        if (delta) {
            const think = delta.reasoning_content || delta.reasoning;
            if (typeof think === 'string' && think.length > 0) {
                callbacks.onThinking?.(think);
            }
            if (typeof delta.content === 'string' && delta.content.length > 0) {
                callbacks.onChunk?.(delta.content);
            }
            if (Array.isArray(delta.tool_calls)) {
                for (const tc of delta.tool_calls) {
                    const idx = typeof tc.index === 'number' ? tc.index : 0;
                    const entry = this.toolMap.get(idx) || { id: '', name: '', argsRaw: '' };
                    if (tc.id) entry.id = String(tc.id);
                    if (tc.function?.name) entry.name += String(tc.function.name);
                    if (typeof tc.function?.arguments === 'string') entry.argsRaw += tc.function.arguments;
                    this.toolMap.set(idx, entry);
                }
            }
        }
        if (parsed.usage) {
            callbacks.onUsage?.({
                promptEvalCount: Number(parsed.usage.prompt_tokens) || 0,
                evalCount: Number(parsed.usage.completion_tokens) || 0
            });
        }
    }

    finalizeToolCalls(): any[] {
        const entries = Array.from(this.toolMap.entries()).sort((a, b) => a[0] - b[0]);
        return entries
            .filter(([, e]) => e.name.trim().length > 0)
            .map(([idx, e]) => ({
                id: e.id || `call_mano_${Date.now()}_${idx}`,
                type: 'function',
                function: {
                    name: e.name.trim(),
                    arguments: safeJsonParseArgs(e.argsRaw)
                }
            }));
    }
}

export function buildOpenAiChatPayload(target: CloudTarget, body: any, stream: boolean): any {
    const opts = body?.options || {};
    const payload: any = {
        model: target.model,
        messages: toOpenAiMessages(body?.messages || []),
        stream
    };
    if (opts.temperature != null) payload.temperature = opts.temperature;
    if (opts.top_p != null) payload.top_p = opts.top_p;
    if (opts.num_predict != null && opts.num_predict > 0) payload.max_tokens = opts.num_predict;
    if (stream && target.provider !== 'gemini') {
        payload.stream_options = { include_usage: true };
    }
    if (Array.isArray(body?.tools) && body.tools.length > 0) {
        payload.tools = body.tools;
        payload.tool_choice = 'auto';
    }
    return payload;
}

export function parseCloudErrorText(statusCode: number, errBody: string, provider: string): string {
    let detail = errBody;
    try {
        const j = JSON.parse(errBody);
        detail = j?.error?.message || j?.message || errBody;
    } catch { /* raw text */ }
    if (statusCode === 429) {
        return `Cloud quota/rate limit reached (HTTP 429 on ${provider}): ${String(detail).slice(0, 220)}`;
    }
    if (statusCode === 401 || statusCode === 403) {
        return `Cloud authentication error (HTTP ${statusCode} on ${provider}): Check API key in Settings. ${String(detail).slice(0, 180)}`;
    }
    return `HTTP ${statusCode} (${provider}): ${String(detail).slice(0, 240)}`;
}

export function streamOpenAiChatRequest(params: {
    target: CloudTarget;
    body: any;
    isAborted: () => boolean;
    onThinking?: (text: string) => void;
    onChunk: (token: string) => void;
    onToolCalls: (calls: any[]) => void;
    onDone: (stats: { promptEvalCount: number; evalCount: number; evalDurationNs: number; totalDurationNs: number }) => void;
    onAborted: () => void;
    onRegisterHandles?: (req: http.ClientRequest | null, res: http.IncomingMessage | null) => void;
}): Promise<{ success?: boolean; error?: string; statusCode?: number; aborted?: boolean }> {
    const { target, body, isAborted, onThinking, onChunk, onToolCalls, onDone, onAborted, onRegisterHandles } = params;
    return new Promise((resolve) => {
        let settled = false;
        let activeReq: http.ClientRequest | null = null;
        let activeRes: http.IncomingMessage | null = null;
        let idleTimer: NodeJS.Timeout | null = null;
        const startTime = Date.now();
        let lastUsage = { promptEvalCount: 0, evalCount: 0 };

        const clearTimer = () => {
            if (idleTimer) {
                clearTimeout(idleTimer);
                idleTimer = null;
            }
        };
        const finish = (val: { success?: boolean; error?: string; statusCode?: number; aborted?: boolean }) => {
            if (settled) return;
            settled = true;
            clearTimer();
            onRegisterHandles?.(null, null);
            resolve(val);
        };
        const resetTimer = () => {
            clearTimer();
            idleTimer = setTimeout(() => {
                if (settled || isAborted()) return;
                try { activeRes?.destroy(); } catch {}
                try { activeReq?.destroy(); } catch {}
                finish({ error: `Cloud stream stalled for 120s (${target.provider})` });
            }, 120000);
        };

        try {
            const parsed = new nodeUrl.URL(target.endpointUrl);
            const lib = parsed.protocol === 'https:' ? https : http;
            const payload = buildOpenAiChatPayload(target, body, true);
            const bodyStr = JSON.stringify(payload);
            const headers: Record<string, string | number> = {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(bodyStr),
                ...(target.apiKey ? { Authorization: `Bearer ${target.apiKey}` } : {}),
                ...(target.extraHeaders || {})
            };

            const req = lib.request(
                {
                    hostname: parsed.hostname,
                    port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
                    path: parsed.pathname + parsed.search,
                    method: 'POST',
                    agent: parsed.protocol === 'https:' ? httpsKeepAliveAgent : httpKeepAliveAgent,
                    headers
                },
                (res) => {
                    activeRes = res;
                    onRegisterHandles?.(req, res);
                    resetTimer();

                    if (isAborted()) {
                        try { res.destroy(); } catch {}
                        onAborted();
                        finish({ aborted: true });
                        return;
                    }

                    if (res.statusCode && res.statusCode >= 400) {
                        let errBody = '';
                        res.on('data', (c: Buffer) => { errBody += c.toString(); });
                        res.on('end', () => {
                            finish({
                                error: parseCloudErrorText(res.statusCode || 500, errBody, target.provider),
                                statusCode: res.statusCode
                            });
                        });
                        return;
                    }

                    const acc = new OpenAiSseAccumulator();
                    let buf = '';
                    let dispatchedFinal = false;

                    const emitEndOnce = () => {
                        if (dispatchedFinal || isAborted()) return;
                        dispatchedFinal = true;
                        const calls = acc.finalizeToolCalls();
                        if (calls.length > 0) onToolCalls(calls);
                        const elapsedNs = (Date.now() - startTime) * 1e6;
                        onDone({
                            promptEvalCount: lastUsage.promptEvalCount,
                            evalCount: lastUsage.evalCount,
                            evalDurationNs: elapsedNs,
                            totalDurationNs: elapsedNs
                        });
                    };

                    const processLine = (line: string) => {
                        const trimmed = line.trim();
                        if (!trimmed || !trimmed.startsWith('data:')) return;
                        const dataStr = trimmed.slice(5).trim();
                        if (!dataStr || dataStr === '[DONE]') return;
                        try {
                            const j = JSON.parse(dataStr);
                            acc.ingestChunk(j, {
                                onThinking,
                                onChunk,
                                onUsage: (u) => { lastUsage = u; }
                            });
                        } catch { /* ignore partial JSON chunk */ }
                    };

                    res.on('data', (chunk: Buffer) => {
                        if (isAborted()) return;
                        resetTimer();
                        buf += chunk.toString();
                        const lines = buf.split('\n');
                        buf = lines.pop() ?? '';
                        for (const l of lines) processLine(l);
                    });

                    res.on('end', () => {
                        if (isAborted()) {
                            onAborted();
                            finish({ aborted: true });
                            return;
                        }
                        if (buf.trim()) processLine(buf.trim());
                        emitEndOnce();
                        finish({ success: true });
                    });

                    res.on('close', () => {
                        if (isAborted() && !settled) {
                            onAborted();
                            finish({ aborted: true });
                        }
                    });

                    res.on('error', (e: Error) => {
                        if (isAborted()) {
                            onAborted();
                            finish({ aborted: true });
                        } else {
                            finish({ error: e.message });
                        }
                    });
                }
            );

            activeReq = req;
            onRegisterHandles?.(req, null);

            req.on('error', (e: Error) => {
                if (isAborted()) {
                    onAborted();
                    finish({ aborted: true });
                } else {
                    const isAbortErr = e.message.includes('socket hang up') || e.message.includes('ECONNRESET');
                    if (isAbortErr) {
                        onAborted();
                        finish({ aborted: true });
                    } else {
                        finish({ error: e.message });
                    }
                }
            });

            req.write(bodyStr);
            req.end();
            resetTimer();
        } catch (e: any) {
            finish({ error: e?.message || String(e) });
        }
    });
}

export function chatOnceOpenAiRequest(target: CloudTarget, body: any, timeoutMs = 120000): Promise<any> {
    return new Promise((resolve) => {
        try {
            const parsed = new nodeUrl.URL(target.endpointUrl);
            const lib = parsed.protocol === 'https:' ? https : http;
            const payload = buildOpenAiChatPayload(target, body, false);
            const bodyStr = JSON.stringify(payload);
            const req = lib.request(
                {
                    hostname: parsed.hostname,
                    port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
                    path: parsed.pathname + parsed.search,
                    method: 'POST',
                    agent: parsed.protocol === 'https:' ? httpsKeepAliveAgent : httpKeepAliveAgent,
                    headers: {
                        'Content-Type': 'application/json',
                        'Content-Length': Buffer.byteLength(bodyStr),
                        ...(target.apiKey ? { Authorization: `Bearer ${target.apiKey}` } : {}),
                        ...(target.extraHeaders || {})
                    }
                },
                (res) => {
                    let data = '';
                    res.on('data', (c: Buffer) => { data += c.toString(); });
                    res.on('end', () => {
                        if (res.statusCode && res.statusCode >= 400) {
                            resolve({ error: parseCloudErrorText(res.statusCode, data, target.provider), statusCode: res.statusCode });
                            return;
                        }
                        try {
                            const j = JSON.parse(data);
                            const msg = j?.choices?.[0]?.message;
                            resolve({ message: { role: 'assistant', content: msg?.content || '' } });
                        } catch {
                            resolve({ error: 'Invalid JSON response from cloud endpoint' });
                        }
                    });
                }
            );
            req.on('error', (e: Error) => resolve({ error: e.message }));
            req.setTimeout(timeoutMs, () => { req.destroy(); resolve({ error: 'Cloud request timed out' }); });
            req.write(bodyStr);
            req.end();
        } catch (e: any) {
            resolve({ error: e?.message || String(e) });
        }
    });
}
