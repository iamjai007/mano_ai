import * as vscode from 'vscode';
import { ollamaJsonRequest } from './ollamaClient';
import { cleanFimResponse, cleanInlineEditResponse } from './parsers';

export function registerInlineEditCommand(context: vscode.ExtensionContext): vscode.Disposable {
    return vscode.commands.registerCommand('mano-ai.inlineEdit', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showWarningMessage('Mano AI: Open a file to use Inline Edit.');
            return;
        }
        const instruction = await vscode.window.showInputBox({
            title: 'Mano AI — Inline Edit (Ctrl+Alt+K)',
            prompt: 'Describe how to modify the selected code (or current file)',
            placeHolder: 'e.g. Add input validation and error handling…'
        });
        if (!instruction) return;

        const doc = editor.document;
        let range: vscode.Range = editor.selection;
        if (range.isEmpty) {
            const lastLine = Math.max(0, doc.lineCount - 1);
            range = new vscode.Range(0, 0, lastLine, doc.lineAt(lastLine).text.length);
        }
        const targetCode = doc.getText(range);

        const cfg = vscode.workspace.getConfiguration('mano-ai');
        const baseUrl = cfg.get<string>('ollamaUrl', 'http://127.0.0.1:11434');
        const model = cfg.get<string>('model', 'mano-uncensored:latest');

        await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: `Mano AI: Editing with ${model}…`, cancellable: false },
            async () => {
                const res = await ollamaJsonRequest(
                    baseUrl,
                    '/api/chat',
                    'POST',
                    {
                        model,
                        stream: false,
                        messages: [
                            { role: 'system', content: 'You are an inline code editor. Output ONLY the exact modified replacement code with NO markdown fences and NO explanations.' },
                            { role: 'user', content: `FILE: ${doc.fileName}\nINSTRUCTION: ${instruction}\n\nCODE:\n${targetCode}` }
                        ],
                        options: { num_ctx: Math.min(cfg.get<number>('numCtx', 32768), 32768), num_predict: -1, temperature: 0.1 }
                    },
                    90000
                );
                const replaced = cleanInlineEditResponse(String(res?.message?.content || ''));
                if (!replaced || res?.error) {
                    vscode.window.showErrorMessage(`Mano AI Inline Edit failed: ${res?.error || 'empty output'}`);
                    return;
                }
                const edit = new vscode.WorkspaceEdit();
                edit.replace(doc.uri, range, replaced);
                await vscode.workspace.applyEdit(edit);
                vscode.window.setStatusBarMessage('$(zap) Mano AI applied inline edit (Ctrl+Z to undo)', 4000);
            }
        );
    });
}

export function registerFimProvider(): vscode.Disposable {
    let debounceTimer: NodeJS.Timeout | null = null;
    let ticketCounter = 0;

    return vscode.languages.registerInlineCompletionItemProvider({ pattern: '**' }, {
        provideInlineCompletionItems(document, position, _context, token) {
            const cfg = vscode.workspace.getConfiguration('mano-ai');
            if (!cfg.get<boolean>('fimEnabled', false)) return [];
            const ticket = ++ticketCounter;

            return new Promise<vscode.InlineCompletionItem[]>((resolve) => {
                let resolved = false;
                const finish = (items: vscode.InlineCompletionItem[]) => {
                    if (!resolved) { resolved = true; resolve(items); }
                };
                if (debounceTimer) clearTimeout(debounceTimer);
                const cancelSub = token.onCancellationRequested(() => {
                    if (debounceTimer) clearTimeout(debounceTimer);
                    finish([]);
                });
                debounceTimer = setTimeout(async () => {
                    cancelSub.dispose();
                    if (token.isCancellationRequested || ticket !== ticketCounter) {
                        finish([]);
                        return;
                    }
                    try {
                        const offset = document.offsetAt(position);
                        const fullText = document.getText();
                        const prefix = fullText.slice(Math.max(0, offset - 2500), offset);
                        const suffix = fullText.slice(offset, Math.min(fullText.length, offset + 800));
                        if (prefix.trim().length < 6) { finish([]); return; }

                        const baseUrl = cfg.get<string>('ollamaUrl', 'http://127.0.0.1:11434');
                        const model = cfg.get<string>('fimModel', '').trim() || cfg.get<string>('model', 'mano-uncensored:latest');

                        const res = await ollamaJsonRequest(
                            baseUrl,
                            '/api/generate',
                            'POST',
                            {
                                model,
                                prompt: prefix,
                                suffix,
                                stream: false,
                                options: { num_predict: 96, temperature: 0.1, stop: ['\n\n'] }
                            },
                            10000
                        );
                        const suggestion = cleanFimResponse(String(res?.response || ''));
                        if (token.isCancellationRequested || ticket !== ticketCounter || !suggestion) {
                            finish([]);
                            return;
                        }
                        finish([new vscode.InlineCompletionItem(suggestion, new vscode.Range(position, position))]);
                    } catch {
                        finish([]);
                    }
                }, 420);
            });
        }
    });
}
