(function () {
    const vscode = acquireVsCodeApi();
    let isStreaming = false;
    let streamBubble = null;
    let streamRaw = '';
    let streamRafId = null;

    function cancelStreamRaf() {
        if (streamRafId !== null) {
            cancelAnimationFrame(streamRafId);
            streamRafId = null;
        }
    }

    function flushStreamPaint() {
        streamRafId = null;
        if (!streamBubble) return;
        streamBubble.textContent = streamRaw;
        scrollBottom();
    }
    let attachments = [];
    let codeBlockStore = new Map();
    let codeSeq = 0;

    const $ = (id) => document.getElementById(id);

    function esc(s) {
        return String(s || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function renderMarkdown(src, thinking) {
        let text = String(src || '');
        const thinks = [];
        if (thinking && thinking.trim()) thinks.push(thinking.trim());
        text = text.replace(/<think>([\s\S]*?)<\/think>/gi, (_, inner) => {
            if (inner.trim()) thinks.push(inner.trim());
            return '';
        });

        const blocks = [];
        let processed = text.replace(/```(\w*(?::[^\s\n]+)?)\n?([\s\S]*?)```/g, (_, lang, code) => {
            const id = `cb_${++codeSeq}`;
            const l = (lang || 'plaintext').split(':')[0].trim() || 'plaintext';
            codeBlockStore.set(id, { code: code.trim(), lang: l });
            blocks.push({ id, lang: l, code: code.trim() });
            return `%%CB_${blocks.length - 1}%%`;
        });

        let html = esc(processed);
        html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
        html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
        html = html.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
        html = html.replace(/\[([^\]]+)\]\((file:\/\/\/?[^)]+)\)/g, (_, label, url) => {
            const m = /^file:\/\/\/?([^#]+?)(?:#L(\d+))?/i.exec(url);
            const fp = m ? decodeURIComponent(m[1]).replace(/^\/([A-Za-z]:)/, '$1') : url;
            const ln = m && m[2] ? m[2] : '1';
            return `<a class="file-link" data-file="${esc(fp)}" data-line="${ln}">${label}</a>`;
        });
        html = html.replace(/^### (.+)$/mg, '<h4>$1</h4>').replace(/^## (.+)$/mg, '<h3>$1</h3>').replace(/^# (.+)$/mg, '<h2>$1</h2>');
        html = html.replace(/\n{2,}/g, '<br><br>').replace(/\n/g, '<br>');

        blocks.forEach((b, i) => {
            const box = `<div class="code-block">
                <div class="code-hdr">
                    <span>${esc(b.lang)}</span>
                    <div class="code-btns">
                        <button class="code-btn" data-code-act="save" data-cid="${b.id}">Save</button>
                        <button class="code-btn" data-code-act="copy" data-cid="${b.id}">Copy</button>
                        <button class="code-btn" data-code-act="insert" data-cid="${b.id}">Insert</button>
                        <button class="code-btn" data-code-act="new" data-cid="${b.id}">New</button>
                    </div>
                </div>
                <pre><code>${esc(b.code)}</code></pre>
            </div>`;
            html = html.replace(`%%CB_${i}%%`, box);
        });

        const thinkHtml = thinks.length
            ? `<details class="think-box"><summary>Reasoning trace (${thinks.join('\n').length} chars)</summary><div class="think-body">${esc(thinks.join('\n\n'))}</div></details>`
            : '';
        return thinkHtml + html;
    }

    function scrollBottom() {
        const el = $('chatMessages');
        if (el) el.scrollTop = el.scrollHeight;
    }

    function setSendBtn(streaming) {
        isStreaming = streaming;
        const b = $('btnSend');
        b.classList.toggle('stop', streaming);
        b.textContent = streaming ? '■' : '→';
        b.title = streaming ? 'Stop' : 'Send (Enter)';
    }

    function appendAssistantHtml(htmlContent, rawCopyText, timeLabel) {
        const r = document.createElement('div');
        r.className = 'msg ai';
        r.innerHTML = `<div class="msg-bubble">${htmlContent}</div>
            <div class="msg-footer">
                <button class="msg-act-btn copy-msg-btn" title="Copy reply">Copy</button>
                <span>${esc(timeLabel || 'just now')}</span>
            </div>`;
        r.querySelector('.copy-msg-btn')?.addEventListener('click', (e) => {
            vscode.postMessage({ type: 'copyText', text: rawCopyText || r.querySelector('.msg-bubble')?.textContent || '' });
            e.target.textContent = 'Copied';
            setTimeout(() => e.target.textContent = 'Copy', 1200);
        });
        return r;
    }

    function appendUser(content, turnId) {
        $('emptyState').style.display = 'none';
        const row = document.createElement('div');
        row.className = 'msg user';
        row.innerHTML = `
            <div class="msg-bubble">${esc(content)}</div>
            ${turnId ? `<div class="msg-hdr"><button class="restore-btn" data-turn="${esc(turnId)}">Restore</button></div>` : ''}
        `;
        $('chatMessages').appendChild(row);
        scrollBottom();
    }

    function appendNotice(text, kind) {
        $('emptyState').style.display = 'none';
        const div = document.createElement('div');
        div.className = `notice ${kind || 'info'}`;
        div.textContent = text;
        $('chatMessages').appendChild(div);
        scrollBottom();
    }

    function appendArtifactCard(art) {
        if (!art) return;
        $('emptyState').style.display = 'none';
        const card = document.createElement('div');
        card.className = 'artifact-card';
        card.innerHTML = `
            <div class="artifact-hdr">
                <span class="artifact-pill">ARTIFACT</span>
                <span class="artifact-title">${esc(art.title || 'Plan')}</span>
            </div>
            <div class="artifact-actions">
                <button class="artifact-open">Open Preview</button>
                ${art.requestFeedback ? '<button class="artifact-proceed">Proceed with Plan</button>' : ''}
            </div>
        `;
        card.querySelector('.artifact-open')?.addEventListener('click', () => {
            vscode.postMessage({ type: 'openArtifact', path: art.path });
        });
        card.querySelector('.artifact-proceed')?.addEventListener('click', (e) => {
            e.target.disabled = true;
            vscode.postMessage({ type: 'proceedPlan' });
        });
        $('chatMessages').appendChild(card);
        scrollBottom();
    }

    function buildToolCard(id, tool, args, statusCls, statusText, output) {
        const div = document.createElement('div');
        div.className = 'tool-card';
        div.id = id;
        const summary = tool === 'execute_command' ? `$ ${args?.command || ''}` : (args?.path || args?.query || args?.pattern || JSON.stringify(args || {}));
        div.innerHTML = `
            <div class="tool-hdr">
                <span>${esc(tool)}</span>
                <span class="tool-badge ${statusCls}" id="tb_${id}">${esc(statusText)}</span>
            </div>
            <div class="tool-sum">${esc(summary)}</div>
            <pre class="tool-out" id="to_${id}" style="${output ? 'display:block' : 'display:none'}">${esc(String(output || '').slice(0, 2000))}</pre>
        `;
        div.querySelector('.tool-hdr').addEventListener('click', () => {
            const o = $('to_' + id);
            if (o && o.textContent) o.style.display = o.style.display === 'none' ? 'block' : 'none';
        });
        return div;
    }

    function renderChips() {
        const wrap = $('chipsWrap');
        wrap.innerHTML = '';
        wrap.style.display = attachments.length > 0 ? 'flex' : 'none';
        attachments.forEach((att, idx) => {
            const chip = document.createElement('span');
            chip.className = 'att-chip';
            chip.innerHTML = `<span>${esc(att.label)}</span><button data-idx="${idx}">×</button>`;
            chip.querySelector('button').addEventListener('click', () => {
                attachments.splice(idx, 1);
                renderChips();
            });
            wrap.appendChild(chip);
        });
    }

    function sendPromptNow() {
        if (isStreaming) {
            vscode.postMessage({ type: 'stop' });
            return;
        }
        const inp = $('chatInput');
        const txt = inp.value.trim();
        if (!txt && attachments.length === 0) return;
        $('acPopup').style.display = 'none';

        let full = '';
        const images = [];
        const filePaths = [];
        for (const a of attachments) {
            if (a.image) images.push(a.image);
            else if (a.content) full += `Context from \`${a.label}\`:\n\`\`\`\n${a.content}\n\`\`\`\n\n`;
            else if (a.filePath) filePaths.push(a.filePath);
            else full += `${a.label} `;
        }
        full += txt;
        attachments = [];
        renderChips();
        inp.value = '';
        inp.style.height = 'auto';
        vscode.postMessage({ type: 'send', text: full, images, filePaths });
    }

    // Event bindings (CSP safe)
    $('chatMessages').addEventListener('click', (e) => {
        const restore = e.target.closest('.restore-btn');
        if (restore) {
            vscode.postMessage({ type: 'restoreTurn', turnId: restore.dataset.turn });
            return;
        }
        const fl = e.target.closest('.file-link');
        if (fl) {
            vscode.postMessage({ type: 'openFileRef', file: fl.dataset.file, line: fl.dataset.line });
            return;
        }
        const cb = e.target.closest('.code-btn');
        if (cb) {
            const data = codeBlockStore.get(cb.dataset.cid);
            if (!data) return;
            const act = cb.dataset.codeAct;
            if (act === 'copy') { vscode.postMessage({ type: 'copyText', text: data.code }); cb.textContent = 'Copied'; setTimeout(() => cb.textContent = 'Copy', 1200); }
            else if (act === 'insert') vscode.postMessage({ type: 'insertCode', code: data.code });
            else if (act === 'new') vscode.postMessage({ type: 'newFileCode', code: data.code, lang: data.lang });
            else if (act === 'save') vscode.postMessage({ type: 'saveCodeToDisk', code: data.code, suggested: `script.${data.lang}` });
            return;
        }
        const qb = e.target.closest('.quick-btn');
        if (qb) {
            $('chatInput').value = qb.dataset.prompt || '';
            sendPromptNow();
        }
    });

    $('btnSend').addEventListener('click', sendPromptNow);
    $('btnAttach').addEventListener('click', () => vscode.postMessage({ type: 'attachActiveFile' }));
    $('btnNewSession').addEventListener('click', () => vscode.postMessage({ type: 'newSession' }));
    $('btnDeleteSession').addEventListener('click', () => vscode.postMessage({ type: 'deleteSession', id: $('sessionSelect').value }));
    $('sessionSelect').addEventListener('change', (e) => vscode.postMessage({ type: 'switchSession', id: e.target.value }));
    $('tokenHud').addEventListener('click', () => vscode.postMessage({ type: 'compactNow' }));
    $('btnSettings').addEventListener('click', () => { $('morePopover').style.display = 'none'; vscode.postMessage({ type: 'openSettings' }); });
    $('btnMoreMenu')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const p = $('morePopover');
        p.style.display = p.style.display === 'none' ? 'flex' : 'none';
    });
    document.addEventListener('click', (e) => {
        const p = $('morePopover');
        if (p && p.style.display !== 'none' && !p.contains(e.target) && e.target.id !== 'btnMoreMenu') {
            p.style.display = 'none';
        }
    });
    $('btnPullModel')?.addEventListener('click', () => { $('morePopover').style.display = 'none'; vscode.postMessage({ type: 'pullModel' }); });
    $('btnRefreshModels')?.addEventListener('click', () => {
        const b = $('btnRefreshModels');
        if (b) b.textContent = 'Refreshing…';
        $('morePopover').style.display = 'none';
        vscode.postMessage({ type: 'refreshModels' });
    });
    $('modelSelect').addEventListener('change', (e) => vscode.postMessage({ type: 'selectModel', model: e.target.value }));
    $('modeFast').addEventListener('click', () => vscode.postMessage({ type: 'setExecMode', mode: 'fast' }));
    $('modePlan').addEventListener('click', () => vscode.postMessage({ type: 'setExecMode', mode: 'plan' }));
    $('chkAgent').addEventListener('change', (e) => vscode.postMessage({ type: 'toggleAgentMode', enabled: e.target.checked }));
    $('chkAuto').addEventListener('change', (e) => vscode.postMessage({ type: 'toggleAutoApprove', enabled: e.target.checked }));
    $('chkHeal').addEventListener('change', (e) => vscode.postMessage({ type: 'toggleSelfHealing', enabled: e.target.checked }));
    $('btnAcceptTurn').addEventListener('click', () => vscode.postMessage({ type: 'acceptTurnFiles' }));
    $('btnRevertTurn').addEventListener('click', () => vscode.postMessage({ type: 'restoreTurn', turnId: '' }));
    $('taskHudHeader').addEventListener('click', () => {
        const s = $('stepsList');
        s.style.display = s.style.display === 'none' ? 'flex' : 'none';
    });

    const inp = $('chatInput');
    inp.addEventListener('input', () => {
        inp.style.height = 'auto';
        inp.style.height = Math.min(inp.scrollHeight, 130) + 'px';
        const val = inp.value;
        const atM = /(^|\s)@([a-zA-Z0-9_.\-/]*)$/.exec(val);
        const slM = /^\/([a-zA-Z0-9_-]*)$/.exec(val);
        if (atM) vscode.postMessage({ type: 'queryMentions', mode: '@', query: atM[2] });
        else if (slM) vscode.postMessage({ type: 'queryMentions', mode: '/', query: slM[1] });
        else $('acPopup').style.display = 'none';
    });
    inp.addEventListener('keydown', (e) => {
        const pop = $('acPopup');
        if (pop.style.display !== 'none') {
            const items = Array.from(pop.querySelectorAll('.ac-item'));
            const cur = items.findIndex(el => el.classList.contains('selected'));
            if (e.key === 'Escape') {
                pop.style.display = 'none';
                return;
            }
            if (e.key === 'ArrowDown' && items.length > 0) {
                e.preventDefault();
                items[cur]?.classList.remove('selected');
                items[(cur + 1) % items.length].classList.add('selected');
                return;
            }
            if (e.key === 'ArrowUp' && items.length > 0) {
                e.preventDefault();
                items[cur]?.classList.remove('selected');
                items[cur <= 0 ? items.length - 1 : cur - 1].classList.add('selected');
                return;
            }
            if (e.key === 'Tab' && items.length > 0) {
                e.preventDefault();
                items[cur >= 0 ? cur : 0]?.click();
                return;
            }
        }
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendPromptNow();
        }
    });
    inp.addEventListener('paste', (e) => {
        for (const item of (e.clipboardData?.items || [])) {
            if (item.type?.startsWith('image/')) {
                const f = item.getAsFile();
                if (!f) continue;
                const r = new FileReader();
                r.onload = () => {
                    const b64 = String(r.result || '').replace(/^data:image\/[^;]+;base64,/, '');
                    if (b64) { attachments.push({ label: 'pasted-image.png', image: b64 }); renderChips(); }
                };
                r.readAsDataURL(f);
            }
        }
    });

    window.addEventListener('message', (event) => {
        const msg = event.data;
        switch (msg.type) {
            case 'models': {
                const rb = $('btnRefreshModels');
                if (rb) rb.textContent = 'Refresh';
                $('ollamaDot').className = (msg.online || String(msg.activeModel || '').startsWith('cloud:')) ? 'dot' : 'dot offline';
                const sel = $('modelSelect');
                sel.innerHTML = '';
                const localGroup = document.createElement('optgroup');
                localGroup.label = 'Local Unlimited (Ollama)';
                for (const m of (msg.models || [])) {
                    const o = document.createElement('option');
                    o.value = m; o.textContent = m;
                    if (m === msg.activeModel) o.selected = true;
                    localGroup.appendChild(o);
                }
                sel.appendChild(localGroup);
                if (Array.isArray(msg.cloudModels) && msg.cloudModels.length > 0) {
                    const cloudGroup = document.createElement('optgroup');
                    cloudGroup.label = 'Free Cloud AI (High-IQ)';
                    for (const cm of msg.cloudModels) {
                        const o = document.createElement('option');
                        o.value = cm.id;
                        o.textContent = `☁ ${cm.label}${cm.configured ? ' ✓' : ' (add key)'}`;
                        if (cm.id === msg.activeModel) o.selected = true;
                        cloudGroup.appendChild(o);
                    }
                    sel.appendChild(cloudGroup);
                }
                break;
            }
            case 'modelCaps': {
                const c = msg.caps;
                const el = $('capsLine');
                el.style.display = 'block';
                el.textContent = `MaxCtx: ${c.maxCtx} · Tools: ${c.supportsTools ? 'Yes' : 'Fallback'} · Vision: ${c.supportsVision ? 'Yes' : 'No'}`;
                break;
            }
            case 'configState':
                $('chkAgent').checked = !!msg.isAgentMode;
                $('chkAuto').checked = !!msg.autoApprove;
                $('chkHeal').checked = !!msg.selfHealing;
                $('modeFast').classList.toggle('active', msg.execMode !== 'plan');
                $('modePlan').classList.toggle('active', msg.execMode === 'plan');
                break;
            case 'tokenHud': {
                const el = $('tokenHud');
                const usedStr = msg.used >= 1000 ? `${(msg.used / 1000).toFixed(1)}k` : `${msg.used}`;
                const maxStr = `${Math.round(msg.max / 1000)}k`;
                el.textContent = `${usedStr} / ${maxStr}${msg.tps ? ` · ${msg.tps}t/s` : ''}`;
                const pct = msg.max > 0 ? (msg.used / msg.max) * 100 : 0;
                el.classList.toggle('warn', pct >= 65 && pct < 85);
                el.classList.toggle('crit', pct >= 85);
                break;
            }
            case 'fullSync': {
                const sel = $('sessionSelect');
                sel.innerHTML = '';
                for (const s of (msg.sessions || [])) {
                    const o = document.createElement('option');
                    o.value = s.id; o.textContent = s.title;
                    if (s.id === msg.activeSessionId) o.selected = true;
                    sel.appendChild(o);
                }
                const box = $('chatMessages');
                Array.from(box.children).forEach(ch => { if (ch.id !== 'emptyState') ch.remove(); });
                codeBlockStore.clear();
                if (!msg.uiItems || msg.uiItems.length === 0) {
                    $('emptyState').style.display = 'block';
                } else {
                    $('emptyState').style.display = 'none';
                    for (const it of msg.uiItems) {
                        if (it.type === 'user') appendUser(it.content, it.turnId);
                        else if (it.type === 'assistant') {
                            box.appendChild(appendAssistantHtml(renderMarkdown(it.content, it.thinking), it.content, ''));
                        } else if (it.type === 'tool') {
                            box.appendChild(buildToolCard(`st_${Date.now()}_${Math.random()}`, it.toolName, it.toolArgs, it.success ? 'ok' : 'err', it.success ? 'Success' : 'Failed', it.content));
                        } else if (it.type === 'notice') {
                            appendNotice(it.content, it.noticeType);
                        } else if (it.type === 'artifact') {
                            appendArtifactCard(it.artifact || { title: it.content, path: '', requestFeedback: false });
                        }
                    }
                    scrollBottom();
                }
                break;
            }
            case 'userMessage':
                appendUser(msg.content, msg.turnId);
                break;
            case 'startStream': {
                cancelStreamRaf();
                $('emptyState').style.display = 'none';
                setSendBtn(true);
                streamRaw = '';
                const r = document.createElement('div');
                r.className = 'msg ai'; r.id = 'activeStreamRow';
                r.innerHTML = `<div class="msg-bubble" id="activeStreamBubble">…</div>`;
                $('chatMessages').appendChild(r);
                streamBubble = $('activeStreamBubble');
                scrollBottom();
                break;
            }
            case 'chunk':
                streamRaw += msg.token || '';
                if (streamRafId === null) {
                    streamRafId = requestAnimationFrame(flushStreamPaint);
                }
                break;
            case 'discardStream':
                cancelStreamRaf();
                $('activeStreamRow')?.remove();
                streamBubble = null; streamRaw = '';
                break;
            case 'finishStream': {
                cancelStreamRaf();
                const finalContent = msg.content || streamRaw;
                if (streamBubble) {
                    streamBubble.innerHTML = renderMarkdown(finalContent, msg.thinking);
                    streamBubble.id = '';
                }
                const rowEl = $('activeStreamRow');
                if (rowEl) {
                    rowEl.id = '';
                    const footer = document.createElement('div');
                    footer.className = 'msg-footer';
                    footer.innerHTML = `<button class="msg-act-btn copy-msg-btn" title="Copy reply">Copy</button><span>just now</span>`;
                    footer.querySelector('.copy-msg-btn')?.addEventListener('click', (e) => {
                        vscode.postMessage({ type: 'copyText', text: finalContent });
                        e.target.textContent = 'Copied';
                        setTimeout(() => e.target.textContent = 'Copy', 1200);
                    });
                    rowEl.appendChild(footer);
                }
                streamBubble = null; streamRaw = '';
                scrollBottom();
                break;
            }
            case 'stopped':
                cancelStreamRaf();
                if (streamBubble) {
                    streamBubble.innerHTML = renderMarkdown(streamRaw + '\n\n*(Stopped by user)*');
                    streamBubble.id = '';
                }
                if ($('activeStreamRow')) $('activeStreamRow').id = '';
                streamBubble = null; streamRaw = '';
                setSendBtn(false);
                break;
            case 'idle':
                cancelStreamRaf();
                setSendBtn(false);
                break;
            case 'error':
                cancelStreamRaf();
                $('activeStreamRow')?.remove();
                appendNotice(`Error: ${msg.message}`, 'error');
                setSendBtn(false);
                break;
            case 'notice':
                appendNotice(msg.content, msg.noticeType);
                break;
            case 'artifactCard':
                appendArtifactCard(msg.artifact);
                break;
            case 'toolStart': {
                const c = buildToolCard(msg.id, msg.tool, msg.args, 'run', 'Running…', '');
                $('chatMessages').appendChild(c);
                scrollBottom();
                break;
            }
            case 'toolEnd': {
                const b = $('tb_' + msg.id);
                const o = $('to_' + msg.id);
                if (b) { b.className = `tool-badge ${msg.success ? 'ok' : 'err'}`; b.textContent = msg.success ? 'Success' : 'Failed'; }
                if (o && msg.output) { o.style.display = 'block'; o.textContent = String(msg.output).slice(0, 2000); }
                scrollBottom();
                break;
            }
            case 'approvalGate': {
                const card = buildToolCard(`g_${msg.id}`, msg.toolName, msg.args, 'run', 'Approve?', '');
                const bar = document.createElement('div');
                bar.className = 'gate-bar';
                bar.innerHTML = `<button class="gate-approve">Approve &amp; Run</button><button class="gate-reject">Reject</button>`;
                bar.querySelector('.gate-approve').addEventListener('click', () => { bar.remove(); vscode.postMessage({ type: 'approveTool', id: msg.id, approved: true }); });
                bar.querySelector('.gate-reject').addEventListener('click', () => { bar.remove(); vscode.postMessage({ type: 'approveTool', id: msg.id, approved: false }); });
                card.appendChild(bar);
                $('chatMessages').appendChild(card);
                scrollBottom();
                break;
            }
            case 'askUserCard': {
                const card = document.createElement('div');
                card.className = 'ask-card';
                card.innerHTML = `<div>${esc(msg.question)}</div><div class="ask-opts"></div><div class="ask-custom-row" style="display:none;gap:4px;margin-top:6px;"><input type="text" class="ask-custom-input" placeholder="Type custom reply…" style="flex:1;"><button class="ask-custom-send">Reply</button></div>`;
                const opts = card.querySelector('.ask-opts');
                const customRow = card.querySelector('.ask-custom-row');
                const customInput = card.querySelector('.ask-custom-input');
                const customSend = card.querySelector('.ask-custom-send');
                const lockCard = () => {
                    card.querySelectorAll('button').forEach(x => { x.disabled = true; });
                    if (customInput) customInput.disabled = true;
                };
                const submitReply = (val) => {
                    lockCard();
                    vscode.postMessage({ type: 'askUserReply', id: msg.id, answer: val });
                };
                const optionList = Array.isArray(msg.options) ? msg.options : [];
                for (const opt of optionList) {
                    const b = document.createElement('button');
                    b.className = 'ask-opt'; b.textContent = opt;
                    b.addEventListener('click', () => submitReply(opt));
                    opts.appendChild(b);
                }
                if (optionList.length > 0) {
                    const cb = document.createElement('button');
                    cb.className = 'ask-opt'; cb.textContent = 'Custom reply…';
                    cb.addEventListener('click', () => {
                        if (customRow) { customRow.style.display = 'flex'; customInput?.focus(); }
                    });
                    opts.appendChild(cb);
                } else if (customRow) {
                    customRow.style.display = 'flex';
                }
                customSend?.addEventListener('click', () => {
                    const v = customInput?.value?.trim();
                    if (v) submitReply(v);
                });
                customInput?.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' && customInput.value.trim()) {
                        e.preventDefault();
                        submitReply(customInput.value.trim());
                    }
                });
                $('chatMessages').appendChild(card);
                scrollBottom();
                break;
            }
            case 'stepsHud':
                $('taskHud').style.display = 'block';
                $('stepsCounter').textContent = `${(msg.steps || []).filter(s => s.status === 'done').length}/${(msg.steps || []).length}`;
                $('stepsList').innerHTML = (msg.steps || []).map(s => `<div class="step-item ${esc(s.status)}">● ${esc(s.title)}</div>`).join('');
                break;
            case 'focusHud':
                $('taskHud').style.display = 'block';
                $('focusLabel').textContent = msg.focus || 'Working…';
                break;
            case 'reviewFiles': {
                const files = msg.files || [];
                const bar = $('reviewBar');
                if (files.length === 0) { bar.style.display = 'none'; break; }
                bar.style.display = 'block';
                $('reviewTitle').textContent = `${files.length} file${files.length === 1 ? '' : 's'} changed (click to diff)`;
                const list = $('reviewFiles');
                list.innerHTML = '';
                for (const fp of files) {
                    const btn = document.createElement('button');
                    btn.className = 'review-chip';
                    btn.textContent = fp.split(/[\\/]/).pop();
                    btn.title = fp;
                    btn.addEventListener('click', () => vscode.postMessage({ type: 'openDiff', filePath: fp }));
                    list.appendChild(btn);
                }
                break;
            }
            case 'attachRange':
                attachments.push(msg.attachment);
                renderChips();
                break;
            case 'autocompleteItems': {
                const pop = $('acPopup');
                const items = msg.items || [];
                if (items.length === 0) { pop.style.display = 'none'; break; }
                pop.innerHTML = '';
                items.forEach((it, idx) => {
                    const row = document.createElement('div');
                    row.className = `ac-item${idx === 0 ? ' selected' : ''}`;
                    row.innerHTML = `<span>${esc(it.title)}</span><span class="ac-sub">${esc(it.sub)}</span>`;
                    row.addEventListener('click', () => {
                        pop.style.display = 'none';
                        if (it.filePath) {
                            attachments.push({ label: it.title, filePath: it.filePath });
                            renderChips();
                            $('chatInput').value = $('chatInput').value.replace(/(^|\s)@[a-zA-Z0-9_.\-/]*$/, '$1');
                        } else if (it.insert) {
                            if ($('chatInput').value.startsWith('/')) $('chatInput').value = it.insert;
                            else $('chatInput').value = $('chatInput').value.replace(/(^|\s)@[a-zA-Z0-9_.\-/]*$/, `$1${it.insert}`);
                        }
                        $('chatInput').focus();
                    });
                    pop.appendChild(row);
                });
                pop.style.display = 'block';
                break;
            }
        }
    });

    vscode.postMessage({ type: 'ready' });
})();
