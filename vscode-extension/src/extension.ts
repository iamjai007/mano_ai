import * as vscode from 'vscode';
import * as path from 'path';
import { CheckpointManager } from './checkpoints';
import { registerFimProvider, registerInlineEditCommand } from './inlineAndFim';
import { stopAllMcp } from './mcpClient';
import { pullOllamaModel } from './ollamaClient';
import { ManoSidebarProvider } from './sidebarProvider';

export function activate(context: vscode.ExtensionContext): void {
    const outputChannel = vscode.window.createOutputChannel('Mano AI Agent');
    const checkpoints = new CheckpointManager(context.globalStorageUri.fsPath);
    const provider = new ManoSidebarProvider(context, checkpoints, outputChannel);

    context.subscriptions.push(
        outputChannel,
        vscode.workspace.registerTextDocumentContentProvider('mano-checkpoint', checkpoints),
        vscode.window.registerWebviewViewProvider(ManoSidebarProvider.viewType, provider, {
            webviewOptions: { retainContextWhenHidden: true }
        }),
        registerInlineEditCommand(context),
        registerFimProvider(),

        vscode.commands.registerCommand('mano-ai.openChat', () => {
            vscode.commands.executeCommand('mano-ai.chatView.focus');
        }),
        vscode.commands.registerCommand('mano-ai.newSession', () => provider.createNewSession()),
        vscode.commands.registerCommand('mano-ai.compactContext', () => provider.compactMemoryNow()),

        vscode.commands.registerCommand('mano-ai.toggleFim', async () => {
            const cfg = vscode.workspace.getConfiguration('mano-ai');
            const next = !cfg.get<boolean>('fimEnabled', false);
            await cfg.update('fimEnabled', next, vscode.ConfigurationTarget.Global);
            vscode.window.showInformationMessage(`Mano AI Ghost Text FIM: ${next ? 'ENABLED' : 'DISABLED'}`);
        }),

        vscode.commands.registerCommand('mano-ai.pullModel', async () => {
            const tag = await vscode.window.showInputBox({
                title: 'Pull Ollama / High-IQ / Abliterated Model',
                prompt: 'Enter Ollama model tag to pull locally',
                placeHolder: 'huihui_ai/gpt-oss-abliterated, huihui_ai/qwen3-coder-abliterated:30b, gpt-oss:20b, or dolphin3:latest'
            });
            if (!tag) return;
            const cfg = vscode.workspace.getConfiguration('mano-ai');
            const baseUrl = cfg.get<string>('ollamaUrl', 'http://127.0.0.1:11434');
            await vscode.window.withProgress(
                { location: vscode.ProgressLocation.Notification, title: `Pulling Ollama model: ${tag}`, cancellable: false },
                async (progress) => {
                    const res = await pullOllamaModel(baseUrl, tag.trim(), (status, pct) => {
                        progress.report({ message: `${status}${pct != null ? ` (${pct}%)` : ''}` });
                    });
                    if (res.error) vscode.window.showErrorMessage(`Pull failed: ${res.error}`);
                    else {
                        await provider.refreshModels();
                        vscode.window.showInformationMessage(`Mano AI: Pulled "${tag}" cleanly!`);
                    }
                }
            );
        }),

        vscode.commands.registerCommand('mano-ai.askAI', async () => {
            const editor = vscode.window.activeTextEditor;
            const selText = editor && !editor.selection.isEmpty ? editor.document.getText(editor.selection) : '';
            const prompt = await vscode.window.showInputBox({
                title: 'Mano AI — Unrestricted Coding Agent',
                prompt: selText ? 'What should Mano AI do with your selection?' : 'Ask Mano AI to build, edit, debug, or execute commands',
                placeHolder: 'Build feature, fix diagnostics, refactor…'
            });
            if (!prompt) return;
            const full = selText ? `${prompt}\n\nSelected code (${path.basename(editor!.document.fileName)}):\n\`\`\`\n${selText}\n\`\`\`` : prompt;
            await provider.sendPrompt(full);
        }),

        vscode.commands.registerCommand('mano-ai.sendSelectionToChat', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) return;
            const sel = editor.selection;
            const base = path.basename(editor.document.fileName);
            const text = sel.isEmpty ? editor.document.lineAt(sel.active.line).text : editor.document.getText(sel);
            provider.attachRangeToComposer(
                `${base}:L${sel.start.line + 1}-${sel.end.line + 1}`,
                editor.document.fileName,
                sel.start.line + 1,
                sel.end.line + 1,
                text
            );
            await vscode.commands.executeCommand('mano-ai.chatView.focus');
        }),

        vscode.commands.registerCommand('mano-ai.chatWithFile', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) return;
            const content = editor.document.getText();
            const base = path.basename(editor.document.fileName);
            await provider.sendPrompt(`Analyze \`${base}\` and identify bugs, architecture, or improvements:\n\`\`\`\n${content}\n\`\`\``);
        })
    );

    const selCmds: [string, string][] = [
        ['mano-ai.explainCode', 'Explain this code thoroughly:'],
        ['mano-ai.refactorCode', 'Refactor and optimize this code directly in the file using edit_file:'],
        ['mano-ai.fixCode', 'Find and fix all bugs, edge cases, and diagnostics issues in this code directly:'],
        ['mano-ai.writeTests', 'Write comprehensive unit tests for this code and execute them until they pass:'],
        ['mano-ai.addDocs', 'Add concise, clean JSDoc/docstrings directly to this code via edit_file:']
    ];
    for (const [cmdId, prefix] of selCmds) {
        context.subscriptions.push(
            vscode.commands.registerCommand(cmdId, async () => {
                const editor = vscode.window.activeTextEditor;
                if (!editor || editor.selection.isEmpty) {
                    vscode.window.showWarningMessage('Mano AI: Select code first.');
                    return;
                }
                const sel = editor.selection;
                const fp = editor.document.fileName;
                const code = editor.document.getText(sel);
                await provider.sendPrompt(`${prefix}\nFile: \`${fp}\` (L${sel.start.line + 1}-L${sel.end.line + 1})\n\`\`\`\n${code}\n\`\`\``);
            })
        );
    }

    if (vscode.env.appName.toLowerCase().includes('mano') && !context.globalState.get<boolean>('manoCodeFirstOpenDone')) {
        context.globalState.update('manoCodeFirstOpenDone', true);
        setTimeout(() => {
            vscode.commands.executeCommand('mano-ai.chatView.focus');
        }, 700);
    }
}

export function deactivate(): void {
    stopAllMcp();
}
