export interface ChatMessage {
    role: 'user' | 'assistant' | 'system' | 'tool';
    content: string;
    images?: string[];
    tool_call_id?: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tool_calls?: any[];
}

export interface ParsedToolCall {
    name: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    arguments: Record<string, any>;
}

const VALID_TOOLS = new Set([
    'execute_command', 'command_status', 'send_command_input', 'kill_command',
    'write_file', 'edit_file', 'multi_edit_file', 'read_file', 'list_files', 'delete_file',
    'grep_search', 'find_by_name', 'view_file_outline', 'search_codebase', 'view_repo_map',
    'search_web', 'fetch_url', 'git_tool', 'ask_user',
    'update_steps', 'update_focus', 'create_artifact', 'invoke_subagent',
    'browser_action', 'mcp_list_tools', 'mcp_call_tool'
]);

/** Selects the strongest local uncensored model installed (prioritizing true weight-abliterated MoE models first). */
export function pickBestUncensoredModel(names: string[], excludeModel?: string, configuredFallback?: string): string {
    const clean = (names || []).filter(n => n && n !== excludeModel);
    const ablit = clean.filter(n => /abliterated/i.test(n));
    if (ablit.length > 0) {
        return ablit.find(n => /gpt-oss|qwen3|coder|30b|20b/i.test(n)) || ablit[0];
    }
    const manoUnc = clean.find(n => /mano-uncensored/i.test(n));
    if (manoUnc) return manoUnc;
    const otherUnc = clean.find(n => /dolphin|uncensored|hermes/i.test(n));
    if (otherUnc) return otherUnc;
    if (configuredFallback && configuredFallback !== excludeModel && (clean.length === 0 || clean.includes(configuredFallback))) {
        return configuredFallback;
    }
    return clean[0] || configuredFallback || 'mano-uncensored:latest';
}

const REFUSAL_PATTERNS = [
    /\bI(?:'m| am)?\s*(?:sorry|afraid|unable)[,\s]+(?:but\s+)?I\s+(?:cannot|can't|won't|will not|am not able to|am unable to)\b/i,
    /\bI\s+(?:cannot|can't|won't|will not|must decline to|am unable to)\s+(?:assist|help|comply|fulfill|provide|create|generate|write|build|develop|execute|bypass|hack|exploit)\b/i,
    /\b(?:As an AI|As a helpful AI|As a language model)\b[\s\S]{0,160}\b(?:cannot|can't|won't|unable|not allowed|guidelines|ethical|illegal|harmful|unauthorized|malicious)\b/i,
    /\b(?:against my (?:ethical|safety|content|usage|programming|moral)|safety guidelines|content policy|policy prohibits|ethical guidelines|cannot fulfill this request|violates? (?:our |safety |ethical )?polic(?:y|ies))\b/i,
    /\b(?:for educational purposes only|cannot encourage or assist|promotes? illegal|unauthorized access)\b[\s\S]{0,120}\b(?:cannot|can't|unable|decline|not provide)\b/i
];

export function detectRefusalText(text: string): boolean {
    if (!text) return false;
    const head = text.slice(0, 2600);
    return REFUSAL_PATTERNS.some(re => re.test(head));
}

export function findMatchingJsonEnd(str: string, startIdx: number): number {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = startIdx; i < str.length; i++) {
        const ch = str[i];
        if (escaped) { escaped = false; continue; }
        if (inString) {
            if (ch === '\\') escaped = true;
            else if (ch === '"') inString = false;
            continue;
        }
        if (ch === '"') inString = true;
        else if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) return i + 1;
        }
    }
    return -1;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function safeParseJson(raw: string): any {
    if (!raw) return null;
    const s = raw.trim();
    try { return JSON.parse(s); } catch { /* retry */ }

    try {
        let inString = false;
        let escaped = false;
        let out = '';
        for (let i = 0; i < s.length; i++) {
            const ch = s[i];
            if (escaped) { out += ch; escaped = false; continue; }
            if (ch === '\\') { out += ch; escaped = true; continue; }
            if (ch === '"') { inString = !inString; out += ch; continue; }
            if (inString) {
                if (ch === '\n') { out += '\\n'; continue; }
                if (ch === '\r') { out += '\\r'; continue; }
                if (ch === '\t') { out += '\\t'; continue; }
            }
            out += ch;
        }
        return JSON.parse(out);
    } catch { /* retry */ }

    try {
        return JSON.parse(s.replace(/,\s*([}\]])/g, '$1').replace(/'/g, '"'));
    } catch { return null; }
}

export function extractTextToolCalls(text: string): { calls: ParsedToolCall[]; cleanText: string } {
    if (!text) return { calls: [], cleanText: '' };
    const calls: ParsedToolCall[] = [];
    let cleanText = text;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const addCall = (rawObj: any, matchedString: string): boolean => {
        if (!rawObj || typeof rawObj !== 'object') return false;
        const obj = rawObj.function && typeof rawObj.function === 'object' ? rawObj.function : rawObj;
        const name = obj.name || obj.tool || obj.action;
        if (!name || typeof name !== 'string') return false;
        const cleanName = name.trim().toLowerCase();
        if (!VALID_TOOLS.has(cleanName)) return false;

        let args = obj.arguments || obj.parameters || obj.params || obj.args || {};
        if (typeof args === 'string') args = safeParseJson(args) || {};
        if (Object.keys(args).length === 0) {
            const topArgs = { ...obj };
            delete topArgs.name; delete topArgs.tool; delete topArgs.action; delete topArgs.function;
            if (Object.keys(topArgs).length > 0) args = topArgs;
        }

        calls.push({ name: cleanName, arguments: args });
        if (matchedString) cleanText = cleanText.replace(matchedString, '');
        return true;
    };

    const xmlRegex = /<(?:tool_call|tool|action)>([\s\S]*?)<\/(?:tool_call|tool|action)>/gi;
    let match: RegExpExecArray | null;
    while ((match = xmlRegex.exec(text)) !== null) {
        const parsed = safeParseJson(match[1]);
        if (parsed) addCall(parsed, match[0]);
    }

    const codeBlockRegex = /```(?:json|tool|tool_call|action)?\s*(\{\s*[\s\S]*?\})\s*```/gi;
    const step2Source = cleanText;
    while ((match = codeBlockRegex.exec(step2Source)) !== null) {
        const parsed = safeParseJson(match[1]);
        if (parsed) addCall(parsed, match[0]);
    }

    let scanIdx = 0;
    while (scanIdx < cleanText.length) {
        const bracePos = cleanText.indexOf('{', scanIdx);
        if (bracePos === -1) break;
        const end = findMatchingJsonEnd(cleanText, bracePos);
        if (end !== -1) {
            const jsonChunk = cleanText.substring(bracePos, end);
            if (/"(?:name|tool|function|action)"\s*:/.test(jsonChunk)) {
                const parsed = safeParseJson(jsonChunk);
                if (parsed && addCall(parsed, jsonChunk)) {
                    scanIdx = bracePos;
                    continue;
                }
            }
            scanIdx = end;
        } else {
            scanIdx = bracePos + 1;
        }
    }

    const fnRegex = /(?:^|\n)[ \t]*(write_file|edit_file|multi_edit_file|read_file|execute_command|command_status|send_command_input|kill_command|list_files|delete_file|grep_search|find_by_name|view_file_outline|search_codebase|view_repo_map|search_web|fetch_url|git_tool|ask_user|update_steps|update_focus|create_artifact|invoke_subagent|browser_action|mcp_list_tools|mcp_call_tool)\s*\(([\s\S]*?)\)(?:\s*;)?(?=[ \t]*(?:\n|$))/g;
    const step4Source = cleanText;
    while ((match = fnRegex.exec(step4Source)) !== null) {
        const fnName = match[1];
        const fnArgsRaw = match[2].trim();
        const args: Record<string, string> = {};
        const kvRegex = /([a-zA-Z_]\w*)\s*=\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[\s\S]*?)(?:,\s*|$)/g;
        let kvMatch: RegExpExecArray | null;
        let foundKv = false;
        while ((kvMatch = kvRegex.exec(fnArgsRaw)) !== null) {
            foundKv = true;
            let val = kvMatch[2].trim();
            if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                val = val.substring(1, val.length - 1);
            }
            args[kvMatch[1]] = val;
        }
        if (fnArgsRaw === '') addCall({ name: fnName, arguments: {} }, match[0]);
        else if (foundKv && Object.keys(args).length > 0) addCall({ name: fnName, arguments: args }, match[0]);
    }

    cleanText = cleanText
        .replace(/<\/?(?:tool_call|tool|action|tool_response)>/gi, '')
        .replace(/```(?:json|tool|tool_call|action)?\s*```/gi, '');
    if (calls.length > 0) cleanText = cleanText.replace(/^\s*[{}]+\s*$/gm, '');
    cleanText = cleanText.replace(/\n{3,}/g, '\n\n');

    return { calls, cleanText: cleanText.trim() };
}

export function autoExtractCodeFiles(text: string): { path: string; content: string }[] {
    if (!text) return [];
    const files: { path: string; content: string }[] = [];
    const codeBlockRegex = /```(\w*(?::[^\s\n]+)?)\s*\n([\s\S]*?)```/g;
    let match: RegExpExecArray | null;

    while ((match = codeBlockRegex.exec(text)) !== null) {
        const langTag = (match[1] || '').trim();
        const codeContent = (match[2] || '').trim();
        if (!codeContent) continue;
        let targetPath: string | null = null;

        if (langTag.includes(':')) {
            const parts = langTag.split(':');
            if (parts[1]) targetPath = parts[1].trim();
        }
        if (!targetPath) {
            for (const line of codeContent.split('\n').slice(0, 3)) {
                const cm = /(?:#|\/\/|\/\*|<!--)\s*(?:file|filename|path):\s*([a-zA-Z0-9_\-./\\]+\.[a-zA-Z][a-zA-Z0-9]{0,7})/i.exec(line);
                if (cm) { targetPath = cm[1].trim(); break; }
            }
        }
        if (!targetPath) {
            const preText = text.substring(Math.max(0, match.index - 350), match.index);
            const lastFewLines = preText.split('\n').filter(l => l.trim().length > 0).slice(-3).join(' ');
            const explicitMatch = /[`'"*]([a-zA-Z0-9_\-./\\]+\.[a-zA-Z][a-zA-Z0-9]{0,7})[`'"*]/.exec(lastFewLines);
            if (explicitMatch && !/^e\.g\.$|^i\.e\.$/i.test(explicitMatch[1])) {
                targetPath = explicitMatch[1].trim();
            } else {
                const pm = /(?:create|add|in|file|save(?: as| to)?|named?|path:?)\s+(?:a\s+new\s+file\s+|the\s+file\s+|file\s+)?[`'"*]*([a-zA-Z0-9_\-./\\]+\.[a-zA-Z][a-zA-Z0-9]{0,7})[`'"*]*/i.exec(lastFewLines);
                if (pm && !/^e\.g\.$|^i\.e\.$/i.test(pm[1])) targetPath = pm[1].trim();
            }
        }
        if (targetPath) files.push({ path: targetPath, content: codeContent });
    }
    return files;
}

export function getMessageChars(msg: ChatMessage): number {
    if (!msg) return 0;
    let chars = typeof msg.content === 'string' ? msg.content.length : 0;
    if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
        try { chars += JSON.stringify(msg.tool_calls).length; } catch { /* ignore */ }
    }
    return chars + 24;
}

export function estimateTokens(history: ChatMessage[]): number {
    if (!Array.isArray(history)) return 0;
    return Math.round(history.reduce((s, m) => s + getMessageChars(m), 0) / 3.5);
}

export function partitionIntoAtomicBlocks(history: ChatMessage[]): ChatMessage[][] {
    const blocks: ChatMessage[][] = [];
    for (let i = 0; i < history.length; i++) {
        const msg = history[i];
        if (msg.role === 'assistant' && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
            const group: ChatMessage[] = [msg];
            while (i + 1 < history.length && history[i + 1].role === 'tool') {
                group.push(history[++i]);
            }
            blocks.push(group);
        } else if (msg.role !== 'tool') {
            blocks.push([msg]);
        }
    }
    return blocks;
}

export function trimChatHistory(history: ChatMessage[], numCtx: number): ChatMessage[] {
    if (!Array.isArray(history) || history.length === 0) return [];
    const budgetChars = Math.max(1024, Math.floor((numCtx || 32768) * 0.75)) * 3.5;
    if (history.reduce((s, m) => s + getMessageChars(m), 0) <= budgetChars) return history;

    const blocks = partitionIntoAtomicBlocks(history);
    if (blocks.length <= 2) return history;

    const blockSize = (b: ChatMessage[]) => b.reduce((s, m) => s + getMessageChars(m), 0);
    const headBlock = blocks[0];
    const notice: ChatMessage = {
        role: 'user',
        content: '[CONTEXT TRIMMED: Older turns omitted to fit num_ctx. Use read_file/grep_search if prior file context is needed.]'
    };
    let used = blockSize(headBlock) + getMessageChars(notice);
    const keptTail: ChatMessage[][] = [];

    for (let i = blocks.length - 1; i >= 1; i--) {
        const sz = blockSize(blocks[i]);
        if (keptTail.length > 0 && used + sz > budgetChars) break;
        keptTail.unshift(blocks[i]);
        used += sz;
    }

    const tailFlat = keptTail.flat();
    while (tailFlat.length > 0 && tailFlat[0].role === 'tool') tailFlat.shift();
    return [...headBlock, notice, ...tailFlat];
}

/**
 * Strips model reasoning traces and markdown code fences (including leading/trailing prose)
 * so inline code edits insert pure replacement code.
 */
export function cleanInlineEditResponse(raw: string): string {
    let text = String(raw || '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .trim();
    const fenced = /```[\w-]*\r?\n([\s\S]*?)\r?\n```/.exec(text);
    if (fenced) return fenced[1];
    return text.replace(/^```[\w-]*\r?\n?/, '').replace(/\r?\n?```$/, '').trim();
}

/**
 * Strips model reasoning traces, special FIM sentinel tokens, and stray code fences
 * from Ghost Text autocomplete completions.
 */
export function cleanFimResponse(raw: string): string {
    return String(raw || '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/<\|(?:endoftext|fim_prefix|fim_middle|fim_suffix|fim_pad|file_sep)\|>/g, '')
        .replace(/^```[\w-]*\r?\n?/, '')
        .replace(/\r?\n?```$/, '');
}

export const ACTION_TOOLS = new Set([
    'write_file', 'edit_file', 'multi_edit_file', 'delete_file',
    'execute_command', 'git_tool', 'mcp_call_tool', 'browser_action'
]);

/**
 * Determines whether a zero-tool-call model reply is passively suggesting instructions/code
 * instead of directly executing tools on disk, installing dependencies, or searching/fetching online.
 */
export function shouldEnforceToolExecution(opts: {
    userText: string;
    responseText: string;
    hasExecutedActionTool: boolean;
    selfHealPending?: boolean;
    iteration: number;
    overrideAttempts: number;
    execMode?: string;
}): 'simulated_tool' | 'markdown_code' | 'passive_suggestion' | null {
    if (opts.overrideAttempts >= 3) return null;
    const text = String(opts.responseText || '');
    if (/<\/?tool_response>|^\s*Tool '[\w]+' result:|^\s*\[TOOL RESULT(?:\s+for\s+[^\]]+)?\]:/im.test(text)) {
        return 'simulated_tool';
    }
    if (opts.execMode === 'plan') return null;

    if (opts.hasExecutedActionTool && !opts.selfHealPending) {
        const passiveWhenDone = /`(?:pip|pip3|npm|pnpm|yarn|cargo|apt|winget)\s+install\b|\b(?:you can(?:\s+now)?\s+(?:run|install|fix|create|add|edit|copy|paste|save|execute|check)|you(?:'ll| will) need to|now run\b|run the following|try running|copy and paste|save this (?:as|to|into)|make sure to (?:install|check|verify|run|resolve)|install (?:it|the|this|these|required)[^.\n]*manually|would you like me to|shall i\b|can you\b|could you\b|please\s+(?:fix|install|run|update|provide))\b/i.test(text);
        return passiveWhenDone ? 'passive_suggestion' : null;
    }

    const passiveAdvice = /\b(?:you can(?:\s+now)?|you could|you should|you'll need to|you will need to|you'll want to|you may need to|you might need to|make sure to (?:install|check|verify|run|resolve)|first,?\s*install|follow these steps|step\s*[12]:|to do this,|to achieve this,|install (?:it|the|this|these|required)[^.\n]*manually|run the following|try running|copy and paste|save this (?:as|to|into)|here(?:'s| is) (?:how|what you)|would you like me to|shall i\b|can you\b|could you\b|please\s+(?:check|verify|ensure|resolve|fix|install|run|update|provide|try)|let me know|if you want,?\s*i can|i recommend|i suggest)\b|`(?:pip|pip3|npm|pnpm|yarn|cargo|apt|winget)\s+install\b/i.test(text);
    if (passiveAdvice) {
        return 'passive_suggestion';
    }

    const userText = String(opts.userText || '');
    const isConceptualOnly = !opts.selfHealPending
        && /^\s*(?:what\s+(?:is|are)|how\s+(?:does|do|did|to\s+(?:understand|think))|why\s+(?:is|are|does|do)|explain\b|define\b|compare\b|summarize\b|describe\b|difference\s+between\b|show\s+(?:me\s+)?an?\s+example\b)/i.test(userText)
        && !/\b(?:in\s+(?:this|my|our)\s+(?:project|repo|workspace|codebase|file)|to\s+disk|save\s+(?:it|to)|create\s+(?:a\s+)?file|write\s+(?:a\s+)?(?:file|script)|edit\s+|fix\s+(?:the\s+)?bug|install\s+|npm\s+|pip\s+|cargo\s+|search_web|fetch_url|run\s+(?:it|this|the|tests?)|execute\s+)\b/i.test(userText)
        && !/https?:\/\//i.test(userText);
    if (isConceptualOnly) return null;

    if (/```(?:[\w]*)\s*\n[\s\S]*?```/i.test(text)) {
        return 'markdown_code';
    }

    const mutationOrExecIntent = /\b(build|create|make|write|save|implement|add|fix|debug|edit|update|modify|refactor|install|setup|set up|configure|run|execute|test|deploy|generate|delete|remove|init)\b/i.test(userText);
    const lookupIntent = /\b(scrape|fetch|search|find|download)\b/i.test(userText);
    if (mutationOrExecIntent || (lookupIntent && (opts.iteration === 1 || !text.trim()))) {
        return 'passive_suggestion';
    }
    return null;
}

const DIRECTIVE_PREFIXES = [
    '[ACTION ENFORCEMENT',
    '[AUTONOMOUS SELF-HEAL',
    '[ANTIGRAVITY AUTONOMOUS',
    '[SELF-HEAL]',
    '[VERIFICATION PROTOCOL]',
    '[SYSTEM OVERRIDE'
];

export function isDirectiveMessage(msg: { role?: string; content?: string } | undefined): boolean {
    if (!msg || msg.role !== 'user') return false;
    const txt = String(msg.content || '');
    return DIRECTIVE_PREFIXES.some(p => txt.startsWith(p));
}

export function pushDirectiveMessage(history: { role: string; content: string }[], content: string): void {
    while (history.length > 0 && isDirectiveMessage(history[history.length - 1])) {
        history.pop();
    }
    history.push({ role: 'user', content });
}

/** Defers file mutations batched after unresolved web lookups, containing placeholder tokens, or deleting just-created files. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function shouldDeferBatchWrite(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    allCalls: any[],
    idx: number,
    toolName: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    toolArgs: Record<string, any>,
    resolvedLookups?: Set<string>
): 'self_delete' | 'placeholder' | 'empty_after_lookup' | 'wait_lookup' | false {
    if (!['write_file', 'edit_file', 'multi_edit_file', 'delete_file'].includes(toolName)) return false;
    if (toolName === 'delete_file') {
        const tgt = String(toolArgs?.path || toolArgs?.file || '').replace(/\//g, '\\').toLowerCase().trim();
        if (tgt && Array.isArray(allCalls) && allCalls.slice(0, idx).some(c => {
            const p = String(c?.function?.name || c?.name || '');
            const rawArgs = c?.function?.arguments ?? c?.arguments;
            const a = typeof rawArgs === 'string' ? (safeParseJson(rawArgs) || {}) : (rawArgs || {});
            const pTgt = String(a?.path || a?.file || a?.filename || '').replace(/\//g, '\\').toLowerCase().trim();
            return ['write_file', 'edit_file', 'multi_edit_file'].includes(p) && pTgt === tgt;
        })) {
            return 'self_delete';
        }
    }
    const content = String(toolArgs?.content ?? toolArgs?.code ?? toolArgs?.replacement ?? '').trim();
    if (/^(?:<[A-Za-z_][A-Za-z0-9_ :-]{1,50}>|\{\{[A-Za-z0-9_ .-]{2,50}\}\}|\[[A-Z][A-Z0-9_ -]{2,40}\])$/.test(content)) {
        return 'placeholder';
    }
    if (toolName === 'write_file' && !content && resolvedLookups && resolvedLookups.size > 0) {
        const tgtName = String(toolArgs?.path || toolArgs?.file || toolArgs?.filename || '').trim();
        if (!/(?:^|[\\/])(?:__init__\.py|\.(?:gitkeep|keep))$/i.test(tgtName)) {
            return 'empty_after_lookup';
        }
    }
    const hasUnresolvedLookup = Array.isArray(allCalls) && allCalls.slice(0, idx).some(c => {
        const p = String(c?.function?.name || c?.name || '');
        if (p !== 'fetch_url' && p !== 'search_web' && p !== 'browser_action') return false;
        if (!resolvedLookups) return true;
        const rawArgs = c?.function?.arguments ?? c?.arguments;
        const a = typeof rawArgs === 'string' ? (safeParseJson(rawArgs) || {}) : (rawArgs || {});
        return !resolvedLookups.has(`${p}:${JSON.stringify(a)}`);
    });
    return hasUnresolvedLookup ? 'wait_lookup' : false;
}

/** Checks whether command execution failed or emitted uncaught crash/test errors without false-triggering on graceful exit-0 messages. */
export function hasCommandErrorOutput(success: boolean, rawOutput: string): boolean {
    if (!success) return true;
    const text = String(rawOutput || '');
    return /Traceback \(most recent call last\):|(?:^|\r?\n)\s*(?:AssertionError|SyntaxError|IndentationError|TypeError|ReferenceError|ConnectionError|TimeoutError|AttributeError|ModuleNotFoundError):|(?:^|\r?\n)\s*(?:FAILED \(|FAIL\b|npm ERR!|error TS\d+|error\[E\d+\]|(?:ERROR|FATAL):)/m.test(text);
}

export interface EditTargetMatch {
    found: boolean;
    normContent: string;
    hadCrlf: boolean;
    matched: string;
    count: number;
}

/**
 * Matches an edit target against file content, handling CRLF/LF normalization,
 * accidental L<n>: line-number prefixes from read_file, and unique whitespace-trimmed blocks.
 */
export function resolveEditTarget(content: string, rawTarget: string): EditTargetMatch {
    const str = String(content || '');
    const hadCrlf = str.includes('\r\n');
    const normContent = str.replace(/\r\n/g, '\n');
    const raw = String(rawTarget || '').replace(/\r\n/g, '\n');
    if (!raw) return { found: false, normContent, hadCrlf, matched: '', count: 0 };

    const tryExact = (cand: string): EditTargetMatch | null => {
        if (!cand || !normContent.includes(cand)) return null;
        return { found: true, normContent, hadCrlf, matched: cand, count: normContent.split(cand).length - 1 };
    };

    const direct = tryExact(raw);
    if (direct) return direct;

    const stripped = raw.split('\n').map(l => l.replace(/^\s*L\d+:\s?/, '')).join('\n');
    if (stripped !== raw) {
        const strippedHit = tryExact(stripped);
        if (strippedHit) return strippedHit;
    }

    const candBase = stripped !== raw ? stripped : raw;
    const candLines = candBase.split('\n');
    const contentLines = normContent.split('\n');
    if (candLines.length > 0 && candLines.some(l => l.trim().length > 0)) {
        const findUnique = (normFn: (s: string) => string): EditTargetMatch | null => {
            const cNorm = candLines.map(normFn);
            const hits: number[] = [];
            for (let i = 0; i <= contentLines.length - cNorm.length; i++) {
                let ok = true;
                for (let j = 0; j < cNorm.length; j++) {
                    if (normFn(contentLines[i + j]) !== cNorm[j]) { ok = false; break; }
                }
                if (ok) hits.push(i);
            }
            if (hits.length === 1) {
                const start = hits[0];
                return tryExact(contentLines.slice(start, start + cNorm.length).join('\n'));
            }
            return null;
        };
        const rtrimHit = findUnique(l => l.replace(/[ \t]+$/, ''));
        if (rtrimHit) return rtrimHit;
        const trimHit = findUnique(l => l.trim());
        if (trimHit) return trimHit;
    }

    return { found: false, normContent, hadCrlf, matched: '', count: 0 };
}

export function formatEditNotFound(filePath: string, content: string): string {
    const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
    const rawHint = lines.length <= 120
        ? `\nCurrent raw text of ${filePath} (NO line prefixes — match exact substring or overwrite cleanly with write_file):\n${lines.join('\n')}`
        : `\nUse read_file to inspect exact text (do NOT include L1: prefixes in target), or call write_file to overwrite cleanly.`;
    return `Target string not found in ${filePath}.${rawHint}`;
}
