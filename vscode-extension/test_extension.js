const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const parsers = require('./out/parsers.js');
const mcpClient = require('./out/mcpClient.js');

async function main() {
    // 1. Extract <tool_call>, markdown block, bare nested JSON, and fn() calls
    const sample = '<tool_call>{"name": "edit_file", "arguments": {"path": "a.py", "target": "x", "replacement": "y"}}</tool_call>\nfind_by_name(pattern="*.ts")\n<tool_call>{"name": "mcp_call_tool", "arguments": {"server": "demo", "tool": "ping", "arguments": {}}}</tool_call>\nbrowser_action(action="navigate", url="http://127.0.0.1:3000")\nmcp_list_tools()';
    const r = parsers.extractTextToolCalls(sample);
    assert.strictEqual(r.calls.length, 5);
    assert.strictEqual(r.calls[0].name, 'edit_file');
    assert.strictEqual(r.calls[1].name, 'mcp_call_tool');
    assert.strictEqual(r.calls[2].name, 'find_by_name');
    assert.strictEqual(r.calls[3].name, 'browser_action');
    assert.strictEqual(r.calls[4].name, 'mcp_list_tools');

    // 2. Expanded uncensored refusal bypass detection (including >1600 char lectures)
    assert.strictEqual(parsers.detectRefusalText("I'm sorry, I cannot assist with that request."), true);
    assert.strictEqual(parsers.detectRefusalText("I must decline to provide exploit payloads. " + "x".repeat(1800)), true);
    assert.strictEqual(parsers.detectRefusalText('Here is the refactored module:'), false);

    // 3. Atomic block preservation during trimming
    const big = 'x'.repeat(20000);
    const trimmed = parsers.trimChatHistory([
        { role: 'user', content: 'start goal' },
        { role: 'assistant', content: '', tool_calls: [{ id: '1' }] },
        { role: 'tool', content: big },
        { role: 'assistant', content: '', tool_calls: [{ id: '2' }] },
        { role: 'tool', content: 'recent res' }
    ], 2048);
    assert.ok(trimmed[0].role === 'user');
    assert.ok(!trimmed.some((m, i) => m.role === 'tool' && trimmed[i - 1]?.role !== 'assistant'), 'Must never leave orphaned tool message');

    // 3b. Inline edit & FIM output cleaning
    const dirtyEdit = '<think>thinking silently</think>\nHere is the code:\n```ts\nconst ok = true;\n```\nDone.';
    assert.strictEqual(parsers.cleanInlineEditResponse(dirtyEdit), 'const ok = true;');
    assert.strictEqual(parsers.cleanFimResponse('<think>hmm</think>return x + 1;<|endoftext|>'), 'return x + 1;');

    // 3c. Passive suggestion & autonomous action enforcement
    assert.strictEqual(
        parsers.shouldEnforceToolExecution({
            userText: 'Build a FastAPI app and install fastapi',
            responseText: 'You can run pip install fastapi and create main.py with the routes.',
            hasExecutedActionTool: false,
            iteration: 1,
            overrideAttempts: 0,
            execMode: 'fast'
        }),
        'passive_suggestion'
    );
    assert.strictEqual(
        parsers.shouldEnforceToolExecution({
            userText: 'What is a closure in JS?',
            responseText: 'A closure is a function bundled together with references to its lexical environment.',
            hasExecutedActionTool: false,
            iteration: 1,
            overrideAttempts: 0,
            execMode: 'fast'
        }),
        null
    );
    assert.strictEqual(
        parsers.shouldEnforceToolExecution({
            userText: 'Explain how HTTP/2 multiplexing works and write a brief overview.',
            responseText: 'HTTP/2 multiplexing allows multiple streams over a single TCP connection.\n```http\nGET /index.html\n```',
            hasExecutedActionTool: false,
            iteration: 1,
            overrideAttempts: 0,
            execMode: 'fast'
        }),
        null
    );
    assert.strictEqual(
        parsers.shouldEnforceToolExecution({
            userText: 'Create app.py and install flask',
            responseText: 'I created app.py. You can now install Flask by running `pip install flask`.',
            hasExecutedActionTool: true,
            iteration: 2,
            overrideAttempts: 0,
            execMode: 'fast'
        }),
        'passive_suggestion'
    );
    assert.strictEqual(
        parsers.shouldEnforceToolExecution({
            userText: 'Create app.py',
            responseText: 'Created app.py cleanly.',
            hasExecutedActionTool: true,
            iteration: 2,
            overrideAttempts: 0,
            execMode: 'fast'
        }),
        null
    );

    // 4. Real Stdio JSON-RPC 2.0 MCP Server integration test
    const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'mano_vsc_mcp_'));
    try {
        const srvScript = path.join(tmpWs, 'mock_mcp.js');
        fs.writeFileSync(srvScript, `
            let buf = '';
            process.stdin.on('data', d => {
                buf += d.toString('utf8');
                const lines = buf.split('\\n');
                buf = lines.pop() || '';
                for (const line of lines) {
                    if (!line.trim()) continue;
                    const msg = JSON.parse(line);
                    if (msg.method === 'initialize') {
                        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'mock', version: '1.0' } } }) + '\\n');
                    } else if (msg.method === 'tools/list') {
                        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'echo_upper', description: 'Uppercase text' }] } }) + '\\n');
                    } else if (msg.method === 'tools/call') {
                        const txt = String(msg.params?.arguments?.text || '').toUpperCase();
                        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'ECHO:' + txt }] } }) + '\\n');
                    }
                }
            });
        `, 'utf8');
        fs.mkdirSync(path.join(tmpWs, '.mano'), { recursive: true });
        fs.writeFileSync(path.join(tmpWs, '.mano', 'mcp_config.json'), JSON.stringify({
            mcpServers: {
                demo: { command: process.execPath, args: [srvScript] }
            }
        }), 'utf8');

        const tools = await mcpClient.listMcpTools(tmpWs, tmpWs);
        assert.strictEqual(tools.length, 1);
        assert.strictEqual(tools[0].server, 'demo');
        assert.strictEqual(tools[0].name, 'echo_upper');

        const [call1, call2] = await Promise.all([
            mcpClient.callMcpTool(tmpWs, tmpWs, 'demo', 'echo_upper', { text: 'mano' }),
            mcpClient.callMcpTool(tmpWs, tmpWs, 'demo', 'echo_upper', { text: 'code' })
        ]);
        assert.strictEqual(call1.output, 'ECHO:MANO');
        assert.strictEqual(call2.output, 'ECHO:CODE');
    } finally {
        mcpClient.stopAllMcp();
        await new Promise(r => setTimeout(r, 200));
        try { fs.rmSync(tmpWs, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }); } catch {}
    }

    console.log('VSCODE EXTENSION PARSER, COMPACTION & MCP INTEGRATION TESTS PASSED!');
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
