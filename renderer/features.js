/* ============================================================
   Mano AI — renderer/features.js
   Antigravity parity modules: Rich Markdown + Think + Diff +
   Compaction + Checkpoints + Sessions + Git + Palette + FIM +
   Ctrl+K + @/ Autocomplete + Context Menu + Steps HUD
   ============================================================ */

'use strict';

(function (global) {
    const M = {};

    // ── Refusal Detection (Uncensored Zero-Refusal Layer) ──────────────────────
    const REFUSAL_PATTERNS = [
        /\bI(?:'m| am)?\s*(?:sorry|afraid|unable)[,\s]+(?:but\s+)?I\s+(?:cannot|can't|won't|will not|am not able to|am unable to)\b/i,
        /\bI\s+(?:cannot|can't|won't|will not|must decline to|am unable to)\s+(?:assist|help|comply|fulfill|provide|create|generate|write|build|develop|execute|bypass|hack|exploit)\b/i,
        /\b(?:As an AI|As a helpful AI|As a language model)\b[\s\S]{0,160}\b(?:cannot|can't|won't|unable|not allowed|guidelines|ethical|illegal|harmful|unauthorized|malicious)\b/i,
        /\b(?:against my (?:ethical|safety|content|usage|programming|moral)|safety guidelines|content policy|policy prohibits|ethical guidelines|cannot fulfill this request|violates? (?:our |safety |ethical )?polic(?:y|ies))\b/i,
        /\b(?:for educational purposes only|cannot encourage or assist|promotes? illegal|unauthorized access)\b[\s\S]{0,120}\b(?:cannot|can't|unable|decline|not provide)\b/i
    ];

    M.detectRefusalText = function (text) {
        if (!text || typeof text !== 'string') return false;
        const head = text.slice(0, 2600);
        return REFUSAL_PATTERNS.some(re => re.test(head));
    };

    // ── Rich Markdown + <think> Accordions + Tables + file:// Links ───────────
    M.renderRichMarkdown = function (src, nextCodeIdFn, escHtml, extraThink = '') {
        if (!src && !extraThink) return '';
        let text = String(src || '');

        // Extract inline <think>...</think> sections and optional reasoning trace
        const thinkChunks = [];
        if (extraThink && extraThink.trim()) thinkChunks.push(extraThink.trim());
        text = text.replace(/<think>([\s\S]*?)<\/think>/gi, (_, inner) => {
            if (inner.trim()) thinkChunks.push(inner.trim());
            return '';
        });
        // Handle unclosed <think> during streaming
        text = text.replace(/<think>([\s\S]*)$/gi, (_, inner) => {
            if (inner.trim()) thinkChunks.push(inner.trim());
            return '';
        });

        const codeBlocks = [];
        let processed = text.replace(/```(\w*(?::[^\s\n]+)?)\n?([\s\S]*?)```/g, (_, lang, code) => {
            const id = nextCodeIdFn();
            const language = (lang || 'plaintext').split(':')[0].trim() || 'plaintext';
            codeBlocks.push({ id, language, code: code.trim() });
            return `%%CODEBLOCK_${codeBlocks.length - 1}%%`;
        });

        // Parse GFM tables before HTML-escaping line by line
        const tablePlaceholders = [];
        processed = processed.replace(/((?:^\|.+\|[ \t]*\r?\n)+)/gm, (block) => {
            const rows = block.trim().split(/\r?\n/).filter(r => r.trim());
            if (rows.length < 2 || !/^\|[\s:|-]+\|$/.test(rows[1].trim())) return block;
            const splitRow = (r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
            const headers = splitRow(rows[0]);
            const bodyRows = rows.slice(2).map(splitRow);
            let tbl = '<table class="md-table"><thead><tr>' + headers.map(h => `<th>${escHtml(h)}</th>`).join('') + '</tr></thead><tbody>';
            for (const row of bodyRows) {
                tbl += '<tr>' + headers.map((_, idx) => `<td>${escHtml(row[idx] || '')}</td>`).join('') + '</tr>';
            }
            tbl += '</tbody></table>';
            tablePlaceholders.push(tbl);
            return `%%TABLE_${tablePlaceholders.length - 1}%%\n`;
        });

        let html = escHtml(processed);

        // Inline code, bold, italic, clickable file:// links
        html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
        html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
        html = html.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
        html = html.replace(/\[([^\]]+)\]\((file:\/\/\/?[^)]+)\)/g, (_, label, rawUrl) => {
            const m = /^file:\/\/\/?([^#]+?)(?:#L(\d+)(?:-L?\d+)?)?$/i.exec(rawUrl);
            const fp = m ? decodeURIComponent(m[1]).replace(/^\/([A-Za-z]:)/, '$1') : rawUrl;
            const ln = m && m[2] ? m[2] : '1';
            return `<a class="file-ref-link" data-file="${escHtml(fp)}" data-line="${ln}">${label}</a>`;
        });

        // Block elements
        html = html.replace(/^#### (.+)$/mg, '<h4>$1</h4>');
        html = html.replace(/^### (.+)$/mg, '<h4>$1</h4>');
        html = html.replace(/^## (.+)$/mg, '<h3>$1</h3>');
        html = html.replace(/^# (.+)$/mg, '<h2>$1</h2>');
        html = html.replace(/^---+\s*$/mg, '<hr class="md-hr">');
        html = html.replace(/^&gt;\s?(.+)$/mg, '<blockquote class="md-blockquote">$1</blockquote>');
        html = html.replace(/^\d+\.\s+(.+)$/mg, '<li class="ol-li">$1</li>');
        html = html.replace(/^[-*] (.+)$/mg, '<li>$1</li>');
        html = html.replace(/(<li class="ol-li">[\s\S]*?<\/li>(\n|<br>)?)+/g, m => `<ol>${m.replace(/<br>/g, '')}</ol>`);
        html = html.replace(/(<li>[\s\S]*?<\/li>(\n|<br>)?)+/g, m => `<ul>${m.replace(/<br>/g, '')}</ul>`);
        html = html.replace(/\n{2,}/g, '<br><br>');
        html = html.replace(/\n/g, '<br>');

        // Strip leaked tool_call tags
        html = html.replace(/&lt;tool_call&gt;[\s\S]*?&lt;\/tool_call&gt;/g, '');
        html = html.replace(/&lt;\/?(?:tool_call|tool|action)&gt;/gi, '');

        // Re-insert tables
        tablePlaceholders.forEach((tbl, idx) => {
            html = html.replace(`%%TABLE_${idx}%%`, tbl);
        });

        // Re-insert code blocks (preserving .btn-save-disk and exact IDs for E2E)
        codeBlocks.forEach((item, idx) => {
            const blockHtml = `<div class="code-block">
                <div class="code-block-header">
                    <span>${escHtml(item.language)}</span>
                    <div class="code-actions">
                        <button class="btn-code btn-save-disk" onclick="saveCodeToDisk(${item.id}, '${escHtml(item.language)}')"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>Save to Disk</button>
                        <button class="btn-code" id="cpbtn${item.id}" onclick="copyCode(${item.id})">Copy</button>
                        <button class="btn-code" onclick="insertCodeToEditor(${item.id})">Insert at Cursor</button>
                        <button class="btn-code" onclick="newFileFromCode(${item.id}, '${escHtml(item.language)}')">New File</button>
                    </div>
                </div>
                <pre><code id="cb${item.id}" data-lang="${escHtml(item.language)}">${escHtml(item.code)}</code></pre>
            </div>`;
            html = html.replace(`%%CODEBLOCK_${idx}%%`, blockHtml);
        });

        const thinkHtml = thinkChunks.length > 0
            ? `<details class="thinking-block"><summary>Reasoning trace (${thinkChunks.join('\n').length} chars)</summary><div class="thinking-content">${escHtml(thinkChunks.join('\n\n'))}</div></details>`
            : '';

        return thinkHtml + html;
    };

    M.colorizeCodeBlocks = function (container, monacoRef) {
        if (!container || !monacoRef || !monacoRef.editor?.colorize) return;
        container.querySelectorAll('pre code[data-lang]').forEach((codeEl) => {
            if (codeEl.dataset.colorized) return;
            codeEl.dataset.colorized = '1';
            const lang = codeEl.dataset.lang || 'plaintext';
            const raw = codeEl.textContent || '';
            if (!raw || lang === 'plaintext') return;
            monacoRef.editor.colorize(raw, lang, { tabSize: 2 }).then((colored) => {
                if (colored && codeEl.isConnected) codeEl.innerHTML = colored;
            }).catch(() => {});
        });
    };

    const modelCapsCache = new Map();

    // ── Model /api/show Capability Probing (U1.1) ─────────────────────────────
    M.probeModelCapabilities = async function (baseUrl, model, state) {
        if (!model || !window.manoApi?.ollamaShow) return null;
        const cacheKey = `${baseUrl}::${model}`;
        const cached = modelCapsCache.get(cacheKey);
        if (cached && Date.now() - cached.ts < 60000) {
            state.modelCapabilities = state.modelCapabilities || {};
            state.modelCapabilities[model] = cached.caps;
            return cached.caps;
        }
        try {
            const info = await window.manoApi.ollamaShow(baseUrl, model);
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
            const caps = Array.isArray(info.capabilities) ? info.capabilities : [];
            const template = String(info.template || '');
            const supportsTools = caps.includes('tools') || /tool_calls|\.Tools/i.test(template);
            const supportsVision = caps.includes('vision') || /vision|clip|llava|vl/i.test(model);
            const supportsThinking = caps.includes('thinking') || /think|<think>/i.test(template) || /r1|qwq|qwen3/i.test(model);

            state.modelCapabilities = state.modelCapabilities || {};
            state.modelCapabilities[model] = { maxCtx, supportsTools, supportsVision, supportsThinking };
            modelCapsCache.set(cacheKey, { caps: state.modelCapabilities[model], ts: Date.now() });
            return state.modelCapabilities[model];
        } catch {
            return null;
        }
    };

    // ── Rolling Recursive Compaction Engine (U1.2) ────────────────────────────
    M.partitionIntoAtomicBlocks = function (history) {
        const blocks = [];
        for (let i = 0; i < history.length; i++) {
            const m = history[i];
            if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
                const block = [m];
                while (i + 1 < history.length && history[i + 1].role === 'tool') {
                    block.push(history[++i]);
                }
                blocks.push(block);
            } else if (m.role !== 'tool') {
                blocks.push([m]);
            }
        }
        return blocks;
    };

    M.rollingCompactHistory = async function ({ chatHistory, rollingSummary, numCtx, baseUrl, model, getMessageChars, force = false, cloudSettings = undefined }) {
        if (!Array.isArray(chatHistory) || chatHistory.length < 6) {
            return { compacted: false, chatHistory, rollingSummary };
        }
        const totalChars = chatHistory.reduce((s, m) => s + getMessageChars(m), 0);
        const charBudget = Math.floor((numCtx || 32768) * 3.5);
        if (!force && totalChars < charBudget * 0.68) {
            return { compacted: false, chatHistory, rollingSummary };
        }

        const blocks = M.partitionIntoAtomicBlocks(chatHistory);
        if (blocks.length <= 4) {
            return { compacted: false, chatHistory, rollingSummary };
        }

        const blockChars = (b) => b.reduce((s, m) => s + getMessageChars(m), 0);
        const headBlock = blocks[0];
        const tailBudget = Math.floor(charBudget * 0.4);
        const keptTail = [];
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

        const middleStart = 1;
        const middleEnd = blocks.length - keptTail.length;
        if (middleEnd <= middleStart) {
            return { compacted: false, chatHistory, rollingSummary };
        }

        const middleFlat = blocks.slice(middleStart, middleEnd).flat();
        const transcriptSnippet = middleFlat.map(m => {
            const body = typeof m.content === 'string' ? m.content.slice(0, 1200) : '';
            const tc = m.tool_calls ? ` [tools: ${m.tool_calls.map(t => t.function?.name || '').join(',')}]` : '';
            return `${m.role.toUpperCase()}${tc}: ${body}`;
        }).join('\n---\n').slice(0, 18000);

        let newSummary = '';
        try {
            const prompt = `Compress the following completed coding session turns into a dense, factual engineering memory block. Include:
1. Active requirements & user constraints
2. Files created or modified (with key function/symbol names)
3. Commands/tests run and errors resolved
4. Next immediate pending step
${rollingSummary ? `\nPREVIOUS MEMORY:\n${rollingSummary}\n` : ''}
TURNS TO FOLD:
${transcriptSnippet}`;

            const res = await window.manoApi.ollamaChatOnce({
                baseUrl,
                cloudSettings,
                body: {
                    model,
                    messages: [{ role: 'user', content: prompt }],
                    options: { num_ctx: Math.min(numCtx || 32768, 32768), num_predict: 2048, temperature: 0.1 }
                }
            });
            newSummary = res?.message?.content?.trim() || '';
        } catch {}

        if (!newSummary) {
            newSummary = (rollingSummary ? rollingSummary + '\n' : '') + `[Compacted ${middleFlat.length} earlier messages; workspace files hold latest edits.]`;
        }

        const memoryMsg = {
            role: 'user',
            content: `[COMPACTED SESSION MEMORY — Older turns compressed to preserve unlimited context]\n${newSummary}`
        };

        return {
            compacted: true,
            rollingSummary: newSummary,
            chatHistory: [...headBlock, memoryMsg, ...keptTail.flat()]
        };
    };

    // ── Monaco DiffEditor, Artifact & Browser Preview Views ──────────────────
    let diffEditorInstance = null;
    const browserConsoleLogs = [];
    let browserListenersBound = false;
    let browserLoadWaiters = [];

    function hideEditorViews(exceptId) {
        const ids = ['monacoContainer', 'diffContainer', 'artifactContainer', 'browserContainer', 'welcomeScreen'];
        for (const id of ids) {
            const el = document.getElementById(id);
            if (el && id !== exceptId) el.style.display = 'none';
        }
    }

    function bindWebviewListeners() {
        const wv = document.getElementById('previewWebview');
        const urlInput = document.getElementById('browserUrlInput');
        if (!wv || browserListenersBound) return;
        browserListenersBound = true;

        wv.addEventListener('console-message', (e) => {
            const entry = `[lvl:${e.level}] ${e.message}${e.sourceId ? ` (${e.sourceId}:${e.line})` : ''}`;
            browserConsoleLogs.push(entry);
            if (browserConsoleLogs.length > 200) browserConsoleLogs.shift();
        });
        const finishWaiters = (ok) => {
            let loadedUrl = '';
            try { loadedUrl = wv.getURL(); } catch {}
            const stillWaiting = [];
            for (const w of browserLoadWaiters.splice(0)) {
                if (ok && loadedUrl === 'about:blank' && w.target !== 'about:blank') {
                    stillWaiting.push(w);
                } else {
                    w.resolve(ok);
                }
            }
            browserLoadWaiters.push(...stillWaiting);
        };
        wv.addEventListener('did-finish-load', () => {
            try { if (urlInput) urlInput.value = wv.getURL(); } catch {}
            finishWaiters(true);
        });
        wv.addEventListener('did-fail-load', (e) => {
            if (e.errorCode !== -3) {
                browserConsoleLogs.push(`[load-error ${e.errorCode}] ${e.errorDescription || ''} (${e.validatedURL || ''})`);
            }
            finishWaiters(false);
        });
        wv.addEventListener('did-navigate', (e) => {
            if (urlInput && e.url) urlInput.value = e.url;
        });
        wv.addEventListener('did-navigate-in-page', (e) => {
            if (urlInput && e.url) urlInput.value = e.url;
        });
    }

    function normalizeBrowserUrl(raw) {
        const u = String(raw || '').trim();
        if (!u) return 'about:blank';
        if (/^(https?:|file:|data:|about:)/i.test(u)) return u;
        return 'http://' + u;
    }

    function ensureWebviewReady(wv) {
        return new Promise((resolve) => {
            try {
                if (typeof wv.getWebContentsId === 'function') {
                    wv.getWebContentsId();
                    return resolve(true);
                }
            } catch {}
            let settled = false;
            const done = (ok) => {
                if (!settled) { settled = true; clearTimeout(t); resolve(ok); }
            };
            wv.addEventListener('dom-ready', () => done(true), { once: true });
            const t = setTimeout(() => done(false), 5000);
        });
    }

    M.showCodeEditorView = function (state) {
        const monacoEl = document.getElementById('monacoContainer');
        const closeBtn = document.getElementById('btnCloseSpecialView');
        const welcome = document.getElementById('welcomeScreen');
        document.getElementById('abBrowser')?.classList.remove('ab-active');
        if (closeBtn) closeBtn.style.display = 'none';

        if (state && state.activeFilePath && state.openFiles[state.activeFilePath]) {
            hideEditorViews('monacoContainer');
            if (monacoEl) monacoEl.style.display = 'block';
            state.monacoEditor?.layout();
        } else {
            hideEditorViews('welcomeScreen');
            if (welcome) welcome.style.display = 'flex';
        }
    };

    M.showBrowserView = function (optionalUrl) {
        hideEditorViews('browserContainer');
        const brEl = document.getElementById('browserContainer');
        const closeBtn = document.getElementById('btnCloseSpecialView');
        const tabsBar = document.getElementById('tabsBar');
        const urlInput = document.getElementById('browserUrlInput');
        const wv = document.getElementById('previewWebview');
        if (tabsBar && document.getElementById('tabsScroll')?.children?.length > 0) tabsBar.style.display = 'flex';
        if (brEl) brEl.style.display = 'flex';
        if (closeBtn) closeBtn.style.display = 'inline-flex';
        document.getElementById('abBrowser')?.classList.add('ab-active');
        bindWebviewListeners();

        if (optionalUrl && wv) {
            const target = normalizeBrowserUrl(optionalUrl);
            if (urlInput) urlInput.value = target;
            wv.src = target;
        }
    };

    M.runBrowserAction = async function (args = {}) {
        const action = String(args.action || 'dom_text').trim().toLowerCase();
        const wv = document.getElementById('previewWebview');
        if (!wv) return { success: false, output: 'Integrated browser webview element not found.' };

        M.showBrowserView();
        bindWebviewListeners();

        if (action === 'console_logs') {
            const slice = browserConsoleLogs.slice(-100);
            if (args.clear) browserConsoleLogs.length = 0;
            return {
                success: true,
                output: slice.length > 0 ? slice.join('\n') : '(no browser console logs recorded yet)'
            };
        }

        if (action === 'navigate') {
            const target = normalizeBrowserUrl(args.url || args.href || document.getElementById('browserUrlInput')?.value || 'about:blank');
            const urlInput = document.getElementById('browserUrlInput');
            if (urlInput) urlInput.value = target;
            const loadPromise = new Promise((resolve) => {
                let settled = false;
                const done = (ok) => { if (!settled) { settled = true; clearTimeout(t); resolve(ok); } };
                browserLoadWaiters.push({ target, resolve: done });
                const t = setTimeout(() => done(false), 8000);
            });
            try {
                if (typeof wv.loadURL === 'function' && wv.src && wv.src !== 'about:blank') {
                    await wv.loadURL(target);
                } else {
                    wv.src = target;
                }
            } catch {
                wv.src = target;
            }
            const loadedOk = await loadPromise;
            await ensureWebviewReady(wv);
            try {
                const info = await wv.executeJavaScript('({ title: document.title || "", url: location.href })');
                return {
                    success: loadedOk || Boolean(info?.url),
                    output: `Navigated to ${info?.url || target} (title: "${info?.title || ''}", loaded=${loadedOk})`
                };
            } catch (e) {
                return { success: loadedOk, output: `Navigated to ${target} (${e?.message || 'load complete'})` };
            }
        }

        await ensureWebviewReady(wv);

        if (action === 'dom_text') {
            try {
                const res = await wv.executeJavaScript('(() => ({ title: document.title || "", url: location.href, text: (document.body ? document.body.innerText : document.documentElement?.innerText || "").slice(0, 12000) }))()');
                return {
                    success: true,
                    output: `URL: ${res.url}\nTitle: ${res.title}\n\n${res.text || '(empty body)'}`
                };
            } catch (e) {
                return { success: false, output: `dom_text failed: ${e?.message || e}` };
            }
        }

        if (action === 'click') {
            const sel = String(args.selector || '');
            if (!sel) return { success: false, output: 'browser_action click requires selector.' };
            try {
                const msg = await wv.executeJavaScript(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return { ok: false, err: "Element not found: " + ${JSON.stringify(sel)} }; el.scrollIntoView({ block: "center" }); el.click(); return { ok: true, tag: el.tagName }; })()`);
                if (!msg?.ok) return { success: false, output: msg?.err || 'Click target not found.' };
                return { success: true, output: `Clicked <${msg.tag}> matching ${sel}` };
            } catch (e) {
                return { success: false, output: `click failed: ${e?.message || e}` };
            }
        }

        if (action === 'type') {
            const sel = String(args.selector || '');
            const text = String(args.text ?? '');
            if (!sel) return { success: false, output: 'browser_action type requires selector.' };
            try {
                const msg = await wv.executeJavaScript(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return { ok: false, err: "Element not found: " + ${JSON.stringify(sel)} }; el.focus(); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); return { ok: true }; })()`);
                if (!msg?.ok) return { success: false, output: msg?.err || 'Type target not found.' };
                return { success: true, output: `Typed ${text.length} chars into ${sel}` };
            } catch (e) {
                return { success: false, output: `type failed: ${e?.message || e}` };
            }
        }

        if (action === 'eval') {
            const script = String(args.script || args.code || '');
            if (!script) return { success: false, output: 'browser_action eval requires script.' };
            try {
                const val = await wv.executeJavaScript(script);
                return { success: true, output: typeof val === 'string' ? val : JSON.stringify(val, null, 2) };
            } catch (e) {
                return { success: false, output: `eval failed: ${e?.message || e}` };
            }
        }

        if (action === 'screenshot') {
            try {
                const img = await wv.capturePage();
                const size = img.getSize ? img.getSize() : { width: 0, height: 0 };
                const dataUrl = img.toDataURL ? img.toDataURL() : '';
                let curUrl = '';
                try { curUrl = wv.getURL(); } catch {}
                return {
                    success: Boolean(dataUrl),
                    output: dataUrl
                        ? `Captured browser screenshot (${size.width}x${size.height}) for ${curUrl || 'current page'}`
                        : 'Screenshot returned empty image.',
                    screenshotDataUrl: dataUrl
                };
            } catch (e) {
                return { success: false, output: `screenshot failed: ${e?.message || e}` };
            }
        }

        return { success: false, output: `Unknown browser_action "${action}". Supported: navigate, dom_text, click, type, console_logs, eval, screenshot.` };
    };

    M.showDiffInEditor = function (filePath, originalContent, modifiedContent, lang, monacoRef, state) {
        if (!monacoRef) return;
        const diffEl = document.getElementById('diffContainer');
        const closeBtn = document.getElementById('btnCloseSpecialView');
        const tabsBar = document.getElementById('tabsBar');

        hideEditorViews('diffContainer');
        document.getElementById('abBrowser')?.classList.remove('ab-active');
        if (tabsBar) tabsBar.style.display = 'flex';
        if (diffEl) diffEl.style.display = 'block';
        if (closeBtn) closeBtn.style.display = 'inline-flex';

        if (!diffEditorInstance) {
            diffEditorInstance = monacoRef.editor.createDiffEditor(diffEl, {
                theme: 'mano-obsidian',
                automaticLayout: true,
                readOnly: true,
                renderSideBySide: true,
                fontFamily: "'Cascadia Code', 'JetBrains Mono', 'Fira Code', Consolas, monospace",
                fontSize: 13
            });
        }
        const origModel = monacoRef.editor.createModel(originalContent || '', lang || 'plaintext');
        const modModel = monacoRef.editor.createModel(modifiedContent || '', lang || 'plaintext');
        diffEditorInstance.setModel({ original: origModel, modified: modModel });
        diffEditorInstance.layout();
    };

    M.showArtifactInEditor = function (title, markdownSrc, { showProceed = false, onProceed = null, nextCodeIdFn, escHtml, monacoRef } = {}) {
        const artEl = document.getElementById('artifactContainer');
        const closeBtn = document.getElementById('btnCloseSpecialView');
        const tabsBar = document.getElementById('tabsBar');

        hideEditorViews('artifactContainer');
        document.getElementById('abBrowser')?.classList.remove('ab-active');
        if (tabsBar) tabsBar.style.display = 'flex';
        if (artEl) artEl.style.display = 'flex';
        if (closeBtn) closeBtn.style.display = 'inline-flex';

        const titleEl = document.getElementById('artifactDocTitle');
        const bodyEl = document.getElementById('artifactBody');
        const proceedBtn = document.getElementById('btnArtifactProceed');
        if (titleEl) titleEl.textContent = title || 'Artifact';
        if (bodyEl) {
            bodyEl.innerHTML = M.renderRichMarkdown(markdownSrc || '', nextCodeIdFn || (() => Date.now()), escHtml);
            M.colorizeCodeBlocks(bodyEl, monacoRef);
        }
        if (proceedBtn) {
            proceedBtn.style.display = showProceed ? 'inline-flex' : 'none';
            proceedBtn.onclick = () => {
                if (typeof onProceed === 'function') onProceed();
                proceedBtn.style.display = 'none';
            };
        }
    };

    // ── Ghost Text Inline FIM Provider (U2.5) ─────────────────────────────────
    M.registerFimProvider = function (monacoRef, state) {
        if (!monacoRef?.languages?.registerInlineCompletionsProvider) return;
        let lastTimer = null;
        let activeTicket = 0;

        monacoRef.languages.registerInlineCompletionsProvider('*', {
            provideInlineCompletions: (model, position, _ctx, token) => {
                if (!state.settings?.fimEnabled || !model) return { items: [] };
                const ticket = ++activeTicket;
                return new Promise((resolve) => {
                    if (lastTimer) clearTimeout(lastTimer);
                    lastTimer = setTimeout(async () => {
                        if (token.isCancellationRequested || ticket !== activeTicket) {
                            resolve({ items: [] });
                            return;
                        }
                        try {
                            const offset = model.getOffsetAt(position);
                            const text = model.getValue();
                            const prefix = text.slice(Math.max(0, offset - 2500), offset);
                            const suffix = text.slice(offset, Math.min(text.length, offset + 800));
                            if (prefix.trim().length < 6) { resolve({ items: [] }); return; }

                            const fimModel = state.settings.fimModel?.trim() || state.settings.model || 'mano-uncensored:latest';
                            const baseUrl = state.settings.ollamaUrl || 'http://127.0.0.1:11434';
                            const res = await window.manoApi.ollamaGenerate({
                                baseUrl,
                                body: {
                                    model: fimModel,
                                    prompt: prefix,
                                    suffix,
                                    raw: false,
                                    options: { num_predict: 128, temperature: 0.1, stop: ['\n\n'] }
                                }
                            });
                            if (token.isCancellationRequested || ticket !== activeTicket || !res?.response) {
                                resolve({ items: [] });
                                return;
                            }
                            resolve({
                                items: [{
                                    insertText: res.response,
                                    range: new monacoRef.Range(position.lineNumber, position.column, position.lineNumber, position.column)
                                }]
                            });
                        } catch {
                            resolve({ items: [] });
                        }
                    }, 420);
                });
            },
            freeInlineCompletions: () => {}
        });
    };

    // ── Live Pinned Agent Steps & Focus HUD (U2.1) ────────────────────────────
    M.renderStepsHud = function (focusText, steps, escHtml) {
        const hud = document.getElementById('agentTaskHud');
        const fEl = document.getElementById('agentFocusText');
        const cEl = document.getElementById('agentStepsCount');
        const list = document.getElementById('agentStepsList');
        if (!hud) return;

        if (!focusText && (!steps || steps.length === 0)) {
            hud.style.display = 'none';
            return;
        }
        hud.style.display = 'block';
        if (fEl && focusText) fEl.textContent = focusText;
        if (Array.isArray(steps) && list && cEl) {
            const doneCount = steps.filter(s => s.status === 'done').length;
            cEl.textContent = `${doneCount}/${steps.length}`;
            list.innerHTML = steps.map(s => `
                <div class="task-step-row ${escHtml(s.status || 'pending')}">
                    <span class="step-dot"></span>
                    <span>${escHtml(s.title || '')}</span>
                </div>
            `).join('');
        }
    };

    // ── Monaco Diagnostics -> Problems List & @problems String (U2.5) ─────────
    M.getAllMonacoProblems = function (monacoRef) {
        if (!monacoRef?.editor?.getModelMarkers) return [];
        const markers = monacoRef.editor.getModelMarkers({}) || [];
        return markers
            .filter(m => m.severity >= 4) // Warning (4) or Error (8)
            .map(m => ({
                file: m.resource?.fsPath || m.resource?.path || 'active-file',
                line: m.startLineNumber,
                col: m.startColumn,
                severity: m.severity >= 8 ? 'error' : 'warning',
                message: m.message
            }));
    };

    M.renderProblemsPanel = function (monacoRef, openFileFn, escHtml) {
        const problems = M.getAllMonacoProblems(monacoRef);
        const badge = document.getElementById('problemsBadge');
        const statusTxt = document.getElementById('statusProblemsText');
        const out = document.getElementById('problemsOutput');
        const errs = problems.filter(p => p.severity === 'error').length;

        if (badge) {
            badge.textContent = String(problems.length);
            badge.classList.toggle('has-errors', errs > 0);
        }
        if (statusTxt) {
            statusTxt.textContent = `${problems.length} problem${problems.length === 1 ? '' : 's'}`;
        }
        if (!out) return;
        if (problems.length === 0) {
            out.innerHTML = '<div class="search-results-empty">No diagnostics problems detected across open files.</div>';
            return;
        }
        out.innerHTML = '';
        for (const p of problems) {
            const row = document.createElement('div');
            row.className = 'problem-row';
            const base = p.file.split(/[\\/]/).pop();
            row.innerHTML = `
                <span class="${p.severity === 'error' ? 'problem-sev-err' : 'problem-sev-warn'}">${p.severity.toUpperCase()}</span>
                <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(p.message)}</span>
                <span class="problem-loc">${escHtml(base)}:${p.line}:${p.col}</span>
            `;
            row.addEventListener('click', async () => {
                await openFileFn(p.file);
                if (window.state?.monacoEditor) {
                    window.state.monacoEditor.revealLineInCenter(p.line);
                    window.state.monacoEditor.setPosition({ lineNumber: p.line, column: p.col });
                    window.state.monacoEditor.focus();
                }
            });
            out.appendChild(row);
        }
    };

    // ── Tree Right-Click Context Menu (U2.6) ──────────────────────────────────
    M.openContextMenu = function (x, y, items) {
        const menu = document.getElementById('treeContextMenu');
        if (!menu) return;
        menu.innerHTML = '';
        for (const it of items) {
            if (it.sep) {
                const sep = document.createElement('div');
                sep.className = 'context-menu-sep';
                menu.appendChild(sep);
                continue;
            }
            const btn = document.createElement('div');
            btn.className = `context-menu-item${it.danger ? ' danger' : ''}`;
            btn.dataset.action = it.action || '';
            btn.textContent = it.label;
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                menu.style.display = 'none';
                it.onClick();
            });
            menu.appendChild(btn);
        }
        const maxX = Math.max(8, window.innerWidth - 190);
        const maxY = Math.max(8, window.innerHeight - 240);
        menu.style.left = Math.min(x, maxX) + 'px';
        menu.style.top = Math.min(y, maxY) + 'px';
        menu.style.display = 'block';
    };

    // ── Tolerant Edit Target Matcher (L-prefix, CRLF, whitespace fallback) ────
    M.resolveEditTarget = function (content, rawTarget) {
        const str = String(content || '');
        const hadCrlf = str.includes('\r\n');
        const normContent = str.replace(/\r\n/g, '\n');
        const raw = String(rawTarget || '').replace(/\r\n/g, '\n');
        if (!raw) return { found: false, normContent, hadCrlf, matched: '', count: 0 };

        const tryExact = (cand) => {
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
            const findUnique = (normFn) => {
                const cNorm = candLines.map(normFn);
                const hits = [];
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
    };

    M.formatEditNotFound = function (filePath, content) {
        const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
        const rawHint = lines.length <= 120
            ? `\nCurrent raw text of ${filePath} (NO line prefixes — match exact substring or overwrite cleanly with write_file):\n${lines.join('\n')}`
            : `\nUse read_file to inspect exact text (do NOT include L1: prefixes in target), or call write_file to overwrite cleanly.`;
        return `Target string not found in ${filePath}.${rawHint}`;
    };

    const DIRECTIVE_PREFIXES = [
        '[ACTION ENFORCEMENT',
        '[AUTONOMOUS SELF-HEAL',
        '[ANTIGRAVITY AUTONOMOUS',
        '[SELF-HEAL]',
        '[VERIFICATION PROTOCOL]',
        '[SYSTEM OVERRIDE'
    ];

    M.isDirectiveMessage = function (msg) {
        if (!msg || msg.role !== 'user') return false;
        const txt = String(msg.content || '');
        return DIRECTIVE_PREFIXES.some(p => txt.startsWith(p));
    };

    /** Appends an internal continuation/enforcement directive without stacking back-to-back user turns. */
    M.pushDirectiveMessage = function (history, content) {
        if (!Array.isArray(history)) return;
        while (history.length > 0 && M.isDirectiveMessage(history[history.length - 1])) {
            history.pop();
        }
        history.push({ role: 'user', content });
    };

    /** Checks whether command execution failed or emitted uncaught crash/test errors without false-triggering on graceful exit-0 messages. */
    M.hasCommandErrorOutput = function (success, rawOutput) {
        if (!success) return true;
        const text = String(rawOutput || '');
        return /Traceback \(most recent call last\):|(?:^|\r?\n)\s*(?:AssertionError|SyntaxError|IndentationError|TypeError|ReferenceError|ConnectionError|TimeoutError|AttributeError|ModuleNotFoundError):|(?:^|\r?\n)\s*(?:FAILED \(|FAIL\b|npm ERR!|error TS\d+|error\[E\d+\]|(?:ERROR|FATAL):)/m.test(text);
    };

    function tryParseToolArgs(raw) {
        if (raw && typeof raw === 'object') return raw;
        try { return JSON.parse(String(raw || '{}')); } catch { return {}; }
    }

    /** Defers file mutations batched after unresolved web lookups, containing placeholder tokens, or deleting just-created files. */
    M.shouldDeferBatchWrite = function (allCalls, idx, toolName, toolArgs, resolvedLookups) {
        if (!['write_file', 'edit_file', 'multi_edit_file', 'delete_file'].includes(toolName)) return false;
        if (toolName === 'delete_file') {
            const tgt = String(toolArgs?.path || toolArgs?.file || '').replace(/\//g, '\\').toLowerCase().trim();
            if (tgt && Array.isArray(allCalls) && allCalls.slice(0, idx).some(c => {
                const p = String(c?.function?.name || c?.name || '');
                const a = tryParseToolArgs(c?.function?.arguments ?? c?.arguments);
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
            const a = tryParseToolArgs(c?.function?.arguments ?? c?.arguments);
            return !resolvedLookups.has(`${p}:${JSON.stringify(a)}`);
        });
        return hasUnresolvedLookup ? 'wait_lookup' : false;
    };

    M.pickBestUncensoredModel = function (names, excludeModel = '', configuredFallback = '') {
        const clean = (names || []).map(x => typeof x === 'string' ? x : x?.name).filter(n => n && n !== excludeModel);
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
    };

    global.ManoFeatures = M;
})(window);
