import * as http from 'http';
import * as https from 'https';
import * as nodeUrl from 'url';
import { ChatMessage, getMessageChars, partitionIntoAtomicBlocks } from './parsers';

export const httpKeepAliveAgent = new http.Agent({ keepAlive: true, maxSockets: 16, keepAliveMsecs: 30000 });
export const httpsKeepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 16, keepAliveMsecs: 30000 });
const modelCapsCache = new Map<string, { caps: ModelCapabilities; ts: number }>();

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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function safeJsonParseArgs(raw: string): Record<string, any> {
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
            } catch { /* ignore */ }
        }
        return {};
    }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toOpenAiMessages(ollamaMessages: any[]): any[] {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const out: any[] = [];
    const callIdsQueue: string[] = [];
    let syntheticSeq = 1;

    for (const m of ollamaMessages || []) {
        if (!m || !m.role) continue;

        if (m.role === 'assistant') {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const assistantMsg: any = { role: 'assistant', content: m.content || '' };
            if (Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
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
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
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
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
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

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildOpenAiChatPayload(target: CloudTarget, body: any, stream: boolean): any {
    const opts = body?.options || {};
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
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

function parseCloudErrorText(statusCode: number, errBody: string, provider: string): string {
    let detail = errBody;
    try {
        const j = JSON.parse(errBody);
        detail = j?.error?.message || j?.message || errBody;
    } catch { /* raw */ }
    if (statusCode === 429) {
        return `Cloud quota/rate limit reached (HTTP 429 on ${provider}): ${String(detail).slice(0, 200)}`;
    }
    if (statusCode === 401 || statusCode === 403) {
        return `Cloud authentication error (HTTP ${statusCode} on ${provider}): Check API key in Settings. ${String(detail).slice(0, 180)}`;
    }
    return `HTTP ${statusCode} (${provider}): ${String(detail).slice(0, 220)}`;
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
                    agent: parsed.protocol === 'https:' ? httpsKeepAliveAgent : httpKeepAliveAgent,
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

export async function probeModelCapabilities(baseUrl: string, model: string, cloudSettings?: CloudSettings): Promise<ModelCapabilities | null> {
    if (!model) return null;
    if (isCloudModel(model)) {
        const hit = listCloudModels(cloudSettings || {}).find(c => c.id === model);
        return {
            maxCtx: hit?.maxCtx || 131072,
            supportsTools: true,
            supportsVision: Boolean(hit?.supportsVision),
            supportsThinking: hit ? hit.supportsThinking : true
        };
    }
    const cacheKey = `${baseUrl}::${model}`;
    const cached = modelCapsCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 60000) {
        return cached.caps;
    }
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
    const resolved: ModelCapabilities = {
        maxCtx,
        supportsTools: caps.includes('tools') || /tool_calls|\.Tools/i.test(template),
        supportsVision: caps.includes('vision') || /vision|clip|llava|vl/i.test(model),
        supportsThinking: caps.includes('thinking') || /think|<think>/i.test(template) || /r1|qwq|qwen3|gpt-oss/i.test(model)
    };
    modelCapsCache.set(cacheKey, { caps: resolved, ts: Date.now() });
    return resolved;
}

export async function listOllamaModels(baseUrl: string): Promise<string[]> {
    const res = await ollamaJsonRequest(baseUrl, '/api/tags', 'GET', undefined, 6000);
    if (res && Array.isArray(res.models)) {
        return res.models.map((m: { name: string }) => m.name).filter(Boolean);
    }
    return [];
}

function streamCloudChat(
    target: CloudTarget,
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
): Promise<{ aborted?: boolean; error?: string; statusCode?: number }> {
    return new Promise((resolve) => {
        let settled = false;
        let idleTimer: NodeJS.Timeout | null = null;
        let activeReq: http.ClientRequest | null = null;
        let activeRes: http.IncomingMessage | null = null;
        const startTime = Date.now();
        let lastUsage = { promptEvalCount: 0, evalCount: 0 };

        const clearIdle = () => {
            if (idleTimer) {
                clearTimeout(idleTimer);
                idleTimer = null;
            }
        };
        const finish = (v: { aborted?: boolean; error?: string; statusCode?: number }) => {
            if (!settled) {
                settled = true;
                clearIdle();
                resolve(v);
            }
        };
        const resetIdle = () => {
            clearIdle();
            idleTimer = setTimeout(() => {
                if (settled || abortSignal?.aborted) return;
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
                    activeRes = res;
                    resetIdle();
                    if (res.statusCode && res.statusCode >= 400) {
                        let errBody = '';
                        res.on('data', (c: Buffer) => { errBody += c.toString(); });
                        res.on('end', () => finish({ error: parseCloudErrorText(res.statusCode || 500, errBody, target.provider), statusCode: res.statusCode }));
                        return;
                    }

                    const acc = new OpenAiSseAccumulator();
                    let buf = '';
                    let sentFinal = false;

                    const emitFinal = () => {
                        if (sentFinal || abortSignal?.aborted) return;
                        sentFinal = true;
                        const calls = acc.finalizeToolCalls();
                        if (calls.length > 0) handlers.onToolCalls?.(calls);
                        const elapsedNs = (Date.now() - startTime) * 1e6;
                        handlers.onDone?.({
                            promptEvalCount: lastUsage.promptEvalCount,
                            evalCount: lastUsage.evalCount,
                            evalDurationNs: elapsedNs,
                            totalDurationNs: elapsedNs
                        });
                    };

                    const processLine = (line: string) => {
                        const trimmed = line.trim();
                        if (!trimmed || !trimmed.startsWith('data:') || abortSignal?.aborted) return;
                        const dataStr = trimmed.slice(5).trim();
                        if (!dataStr || dataStr === '[DONE]') return;
                        try {
                            const j = JSON.parse(dataStr);
                            acc.ingestChunk(j, {
                                onThinking: handlers.onThinking,
                                onChunk: handlers.onChunk,
                                onUsage: (u) => { lastUsage = u; }
                            });
                        } catch { /* ignore partial lines */ }
                    };

                    res.on('data', (chunk: Buffer) => {
                        if (abortSignal?.aborted) return;
                        resetIdle();
                        buf += chunk.toString();
                        const lines = buf.split('\n');
                        buf = lines.pop() ?? '';
                        for (const l of lines) processLine(l);
                    });

                    res.on('end', () => {
                        if (abortSignal?.aborted) { finish({ aborted: true }); return; }
                        if (buf.trim()) processLine(buf.trim());
                        emitFinal();
                        finish({});
                    });

                    res.on('error', (e: Error) => {
                        finish(abortSignal?.aborted ? { aborted: true } : { error: e.message });
                    });
                }
            );

            activeReq = req;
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
            resetIdle();
        } catch (e) {
            finish({ error: e instanceof Error ? e.message : String(e) });
        }
    });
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
    abortSignal?: AbortSignal,
    cloudSettings?: CloudSettings
): Promise<{ aborted?: boolean; error?: string; statusCode?: number }> {
    if (isCloudModel(body?.model)) {
        const resolved = resolveCloudTarget(String(body.model), cloudSettings || {});
        if (resolved.error || !resolved.target) {
            return { error: resolved.error || 'Cloud API key not set.', statusCode: 401 };
        }
        return streamCloudChat(resolved.target, body, handlers, abortSignal);
    }

    return new Promise((resolve) => {
        let settled = false;
        let activeReq: http.ClientRequest | null = null;
        let activeRes: http.IncomingMessage | null = null;
        let idleTimer: NodeJS.Timeout | null = null;
        const clearIdle = () => {
            if (idleTimer) {
                clearTimeout(idleTimer);
                idleTimer = null;
            }
        };
        const finish = (v: { aborted?: boolean; error?: string; statusCode?: number }) => {
            if (!settled) {
                settled = true;
                clearIdle();
                resolve(v);
            }
        };
        const resetIdle = () => {
            clearIdle();
            idleTimer = setTimeout(() => {
                if (settled || abortSignal?.aborted) return;
                try { activeRes?.destroy(); } catch {}
                try { activeReq?.destroy(); } catch {}
                finish({ error: 'Ollama response stalled (no stream activity for 240s).' });
            }, 240000);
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
                    agent: parsed.protocol === 'https:' ? httpsKeepAliveAgent : httpKeepAliveAgent,
                    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) }
                },
                (res) => {
                    activeRes = res;
                    resetIdle();
                    if (res.statusCode && res.statusCode >= 400) {
                        let errBody = '';
                        res.on('data', (c: Buffer) => { errBody += c.toString(); });
                        res.on('end', () => finish({ error: `HTTP ${res.statusCode}: ${errBody.slice(0, 220)}`, statusCode: res.statusCode }));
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
                        resetIdle();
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
            activeReq = req;
            resetIdle();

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
    cloudSettings?: CloudSettings;
}): Promise<{ compacted: boolean; chatHistory: ChatMessage[]; rollingSummary: string }> {
    const { chatHistory, rollingSummary, numCtx, baseUrl, model, force, cloudSettings } = params;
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
        const summaryPrompt = `Summarize these coding turns into concise technical session memory (active requirements, modified files/symbols, commands run, next step).\n${rollingSummary ? `PRIOR MEMORY:\n${rollingSummary}\n\n` : ''}TURNS:\n${transcript}`;
        if (isCloudModel(model)) {
            const resolved = resolveCloudTarget(model, cloudSettings || {});
            if (resolved.target) {
                let txt = '';
                const sRes = await streamCloudChat(
                    resolved.target,
                    { messages: [{ role: 'user', content: summaryPrompt }], options: { num_predict: 2048, temperature: 0.1 } },
                    { onChunk: (t) => { txt += t; } }
                );
                if (!sRes.error && txt.trim()) nextSummary = txt.trim();
            }
        } else {
            const res = await ollamaJsonRequest(
                baseUrl,
                '/api/chat',
                'POST',
                {
                    model,
                    stream: false,
                    messages: [{ role: 'user', content: summaryPrompt }],
                    options: { num_ctx: Math.min(numCtx || 32768, 32768), num_predict: 2048, temperature: 0.1 }
                },
                120000
            );
            nextSummary = res?.message?.content?.trim() || '';
        }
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

/** Single-turn chat helper supporting both local Ollama and Cloud OpenAI endpoints with tool_calls. */
export async function ollamaChatOnceWithCloud(
    baseUrl: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: any,
    cloudSettings?: CloudSettings
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<{ message?: { role: string; content: string; tool_calls?: any[] }; error?: string }> {
    const model = String(body?.model || '');
    if (isCloudModel(model)) {
        const resolved = resolveCloudTarget(model, cloudSettings || {});
        if (resolved.error || !resolved.target) return { error: resolved.error || 'Cloud API key not configured.' };
        let content = '';
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let calls: any[] = [];
        const sRes = await streamCloudChat(
            resolved.target,
            body,
            {
                onChunk: (t) => { content += t; },
                onToolCalls: (c) => { calls = calls.concat(c); }
            }
        );
        if (sRes.error) return { error: sRes.error };
        return { message: { role: 'assistant', content, ...(calls.length ? { tool_calls: calls } : {}) } };
    }
    return ollamaJsonRequest(baseUrl, '/api/chat', 'POST', { ...body, stream: false }, 180000);
}
