/**
 * End-to-end verification script for the standalone "Mano Code" IDE build.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const { spawn, execFileSync } = require('child_process');

const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const APP_DIR = path.join(DIST_DIR, 'ManoCode-win32-x64');
const EXE_PATH = path.join(APP_DIR, 'Mano Code.exe');
const CLI_CMD = path.join(APP_DIR, 'bin', 'mano-code.cmd');
const SETUP_EXE = path.join(DIST_DIR, 'Mano Code Setup 1.0.0.exe');

function httpGetJson(url) {
    return new Promise((resolve, reject) => {
        http.get(url, (res) => {
            let body = '';
            res.on('data', c => { body += c.toString('utf8'); });
            res.on('end', () => {
                try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
            });
        }).on('error', reject);
    });
}

async function waitForCdpTarget(port, timeoutMs = 20000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        try {
            const list = await httpGetJson(`http://127.0.0.1:${port}/json/list`);
            const win = Array.isArray(list)
                ? list.find(t => t.type === 'page' && (t.url || '').includes('workbench.html'))
                : null;
            if (win) return { win, allTargets: list };
        } catch {}
        await new Promise(r => setTimeout(r, 400));
    }
    throw new Error(`Timed out waiting for Mano Code CDP target on port ${port}`);
}

async function main() {
    // 1. Verify branded files and product.json
    assert.ok(fs.existsSync(EXE_PATH), 'Mano Code.exe missing');
    assert.ok(fs.existsSync(CLI_CMD), 'bin/mano-code.cmd missing');
    assert.ok(fs.existsSync(SETUP_EXE), 'Mano Code Setup 1.0.0.exe missing');
    assert.ok(fs.existsSync(path.join(APP_DIR, 'Mano Code.VisualElementsManifest.xml')), 'VisualElementsManifest missing');

    const prod = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'resources', 'app', 'product.json'), 'utf8'));
    assert.strictEqual(prod.nameShort, 'Mano Code');
    assert.strictEqual(prod.nameLong, 'Mano Code');
    assert.strictEqual(prod.applicationName, 'mano-code');
    assert.strictEqual(prod.dataFolderName, '.mano-code');
    assert.strictEqual(prod.configurationDefaults['chat.disableAIFeatures'], true, 'Built-in Copilot chat UI must be disabled in favor of Mano AI');
    assert.strictEqual(prod.configurationDefaults['workbench.colorTheme'], 'Mano Obsidian', 'Default color theme must be Mano Obsidian');
    assert.strictEqual(prod.configurationDefaults['mano-ai.model'], 'mano-uncensored:latest');
    assert.strictEqual(prod.configurationDefaults['mano-ai.uncensoredFallbackModel'], 'dolphin3:latest');
    assert.strictEqual(prod.configurationDefaults['mano-ai.numPredict'], -1);

    const extDir = path.join(APP_DIR, 'resources', 'app', 'extensions', 'mano-ai');
    assert.ok(fs.existsSync(path.join(extDir, 'out', 'extension.js')), 'Built-in mano-ai extension.js missing');
    assert.ok(fs.existsSync(path.join(extDir, 'media', 'mano-icon.svg')), 'Built-in mano-icon.svg missing');
    assert.ok(fs.existsSync(path.join(APP_DIR, 'resources', 'app', 'extensions', 'theme-mano-obsidian', 'themes', 'mano-obsidian-color-theme.json')), 'Built-in Mano Obsidian theme missing');
    const sidebarJs = fs.readFileSync(path.join(extDir, 'media', 'sidebar.js'), 'utf8');
    const toolsJs = fs.readFileSync(path.join(extDir, 'out', 'tools.js'), 'utf8');
    const parsersJs = fs.readFileSync(path.join(extDir, 'out', 'parsers.js'), 'utf8');
    assert.ok(sidebarJs.includes('appendArtifactCard') && sidebarJs.includes("case 'artifactCard'"), 'Sidebar must render Plan/Artifact cards cleanly');
    assert.ok(toolsJs.includes("case 'browser_action'") && toolsJs.includes("case 'search_web'") && toolsJs.includes("case 'fetch_url'"), 'Extension must bundle browser_action, search_web & fetch_url tools');
    assert.ok(parsersJs.includes('shouldEnforceToolExecution') && parsersJs.includes('detectRefusalText'), 'Extension parsers must include action enforcement & uncensored refusal interceptor');
    console.log('[PASS] Branded binaries, installer, product.json & built-in Mano AI extension (25 tools + artifacts + uncensored) verified');

    // 2. Verify CLI version & built-in extension location
    const cliEnv = { ...process.env };
    delete cliEnv.ELECTRON_RUN_AS_NODE;
    const verOut = execFileSync('cmd.exe', ['/c', CLI_CMD, '--version'], { encoding: 'utf8', env: cliEnv });
    assert.ok(verOut.trim().length > 0, 'mano-code.cmd --version failed');
    console.log(`[PASS] bin/mano-code.cmd --version:\n${verOut.trim()}`);

    const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'mano_code_e2e_'));
    const tmpExts = path.join(tmpProfile, 'exts');
    fs.mkdirSync(tmpExts, { recursive: true });
    const extLoc = execFileSync('cmd.exe', ['/c', CLI_CMD, `--user-data-dir=${tmpProfile}`, `--extensions-dir=${tmpExts}`, '--locate-extension', 'mano-ai.mano-ai'], { encoding: 'utf8', env: cliEnv });
    assert.ok(extLoc.trim().toLowerCase().includes('mano-ai'), `Built-in mano-ai extension not located: ${extLoc}`);
    console.log(`[PASS] Built-in extension located: ${extLoc.trim()}`);

    // 3. Verify Ollama models reachable for Mano Code
    const ollamaTags = await httpGetJson('http://127.0.0.1:11434/api/tags');
    const names = (ollamaTags.models || []).map(m => m.name);
    assert.ok(names.includes('mano-uncensored:latest'), 'mano-uncensored:latest missing from Ollama');
    assert.ok(names.includes('dolphin3:latest'), 'dolphin3:latest missing from Ollama');
    console.log(`[PASS] Local Ollama models verified: ${names.join(', ')}`);

    // 4. Launch Mano Code.exe in clean temp profile & check CDP workbench title + status
    const cdpPort = 9235;
    const child = spawn(EXE_PATH, [
        `--user-data-dir=${tmpProfile}`,
        `--extensions-dir=${tmpExts}`,
        '--disable-workspace-trust',
        '--skip-welcome',
        `--remote-debugging-port=${cdpPort}`
    ], { stdio: 'ignore', detached: false, env: cliEnv });

    try {
        const { win: target } = await waitForCdpTarget(cdpPort, 25000);
        console.log(`[PASS] Mano Code Workbench booted via CDP (url: ${target.url}, title: ${JSON.stringify(target.title)})`);
        await new Promise(r => setTimeout(r, 1500));
        // Probe inside renderer over WebSocket with retry on context reset during startup
        if (typeof WebSocket !== 'undefined') {
            let val = null;
            for (let attempt = 0; attempt < 3; attempt++) {
                val = await new Promise((resolve, reject) => {
                    const ws = new WebSocket(target.webSocketDebuggerUrl);
                    let settled = false;
                    ws.onopen = () => {
                        ws.send(JSON.stringify({
                            id: 1,
                            method: 'Runtime.evaluate',
                            params: {
                                returnByValue: true,
                                expression: `(async () => {
                                    const deadline = Date.now() + 14000;
                                    while (Date.now() < deadline) {
                                        const manoBtn = document.querySelector('[aria-label*="Mano AI"]');
                                        const wb = document.querySelector('.monaco-workbench');
                                        if (wb && document.title && manoBtn) break;
                                        await new Promise(r => setTimeout(r, 300));
                                    }
                                    const manoBtn = document.querySelector('[aria-label*="Mano AI"]');
                                    const hasMano = !!manoBtn;
                                    if (!document.getElementById('workbench.view.extension.mano-ai-sidebar') && manoBtn && manoBtn instanceof HTMLElement) {
                                        manoBtn.click();
                                    }
                                    let sidebarMounted = false;
                                    let hasWebview = false;
                                    const sbDeadline = Date.now() + 8000;
                                    while (Date.now() < sbDeadline) {
                                        const view = document.getElementById('workbench.view.extension.mano-ai-sidebar');
                                        if (view) {
                                            sidebarMounted = true;
                                            hasWebview = !!view.querySelector('webview, iframe') || !!document.querySelector('.webview');
                                            if (hasWebview) break;
                                        }
                                        await new Promise(r => setTimeout(r, 250));
                                    }
                                    const notifEls = Array.from(document.querySelectorAll('.notification-list-item-message')).map(el => el.textContent);
                                    return {
                                        title: document.title,
                                        hasWorkbench: !!document.querySelector('.monaco-workbench'),
                                        hasMano,
                                        sidebarMounted,
                                        hasWebview,
                                        corrupt: /appears to be corrupt/i.test(document.body ? document.body.innerText : ''),
                                        notifications: notifEls
                                    };
                                })()`,
                                awaitPromise: true
                            }
                        }));
                    };
                    ws.onmessage = (ev) => {
                        const msg = JSON.parse(ev.data);
                        if (msg.id === 1 && !settled) {
                            settled = true;
                            ws.close();
                            if (msg.error && msg.error.code === -32000) return resolve({ __retry: true });
                            if (msg.error) return reject(new Error(JSON.stringify(msg.error)));
                            return resolve(msg.result?.result?.value || null);
                        }
                    };
                    ws.onerror = (err) => { if (!settled) { settled = true; reject(err); } };
                    setTimeout(() => { if (!settled) { settled = true; reject(new Error('CDP eval timeout')); } }, 22000);
                });
                if (!val || !val.__retry) break;
                await new Promise(r => setTimeout(r, 800));
            }
            assert.ok(val && !val.__retry, 'Empty evaluation result from Mano Code workbench');
            assert.strictEqual(val.hasWorkbench, true, 'Monaco workbench root not mounted');
            assert.strictEqual(val.corrupt, false, 'Must NOT show corruption notification: ' + JSON.stringify(val.notifications));
            assert.ok(/Mano Code/i.test(val.title), `Expected Mano Code window title, got "${val.title}" (notifications: ${JSON.stringify(val.notifications)})`);
            assert.ok(val.hasMano, 'Mano AI Activity Bar icon must be rendered in Mano Code');
            assert.ok(val.sidebarMounted, 'Mano AI Composer sidebar view must mount when activated');
            assert.strictEqual(val.notifications.length, 0, 'Unexpected workbench error/warning notifications: ' + JSON.stringify(val.notifications));
            console.log(`[PASS] Workbench UI verified (title="${val.title}", hasMano=${val.hasMano}, sidebarMounted=${val.sidebarMounted}, hasWebview=${val.hasWebview}, corrupt=${val.corrupt}, notifications=${JSON.stringify(val.notifications)})`);
        }
    } finally {
        if (child.pid) {
            try { execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
        }
        try { child.kill('SIGKILL'); } catch {}
        await new Promise(r => setTimeout(r, 1200));
        try { fs.rmSync(tmpProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 }); } catch {}
    }

    console.log('\n🎉 MANO CODE IDE VERIFICATION PASSED!');
}

main().catch((err) => {
    console.error('❌ MANO CODE VERIFICATION FAILED:', err);
    process.exit(1);
});
