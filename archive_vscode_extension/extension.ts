import * as vscode from 'vscode';
import * as path from 'path';
import { ChatPanel } from './chatPanel';

export function activate(context: vscode.ExtensionContext) {

    // ── Open / focus the chat panel ──────────────────────────────────────
    context.subscriptions.push(
        vscode.commands.registerCommand('mano-ai.openChat', () => {
            ChatPanel.createOrShow(context.extensionUri);
        })
    );

    // ── Quick Ask: prompt box + optional highlighted code context ────────
    context.subscriptions.push(
        vscode.commands.registerCommand('mano-ai.askAI', async () => {
            const editor   = vscode.window.activeTextEditor;
            const selected = editor?.document.getText(editor.selection).trim();

            const prompt = await vscode.window.showInputBox({
                prompt: 'What do you want the local AI to do?',
                placeHolder: 'Build an API, write a scraper, refactor this, find vulnerabilities…'
            });
            if (!prompt) { return; }

            const panel = ChatPanel.createOrShow(context.extensionUri);
            panel.chat(prompt, selected || undefined);
        })
    );

    // ── Send Entire Current File to AI ───────────────────────────────────
    context.subscriptions.push(
        vscode.commands.registerCommand('mano-ai.chatWithFile', () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showWarningMessage('Mano AI: No active file open.');
                return;
            }
            const fileContent = editor.document.getText();
            const fileName = path.basename(editor.document.fileName);
            const panel = ChatPanel.createOrShow(context.extensionUri);
            panel.chat(`I am working on \`${fileName}\`. Here is the full file content. Review it, understand its architecture, and ask how you can help or suggest improvements:`, fileContent);
        })
    );

    // ── Explain selected code ────────────────────────────────────────────
    context.subscriptions.push(
        vscode.commands.registerCommand('mano-ai.explainCode', () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor || editor.selection.isEmpty) {
                vscode.window.showWarningMessage('Mano AI: Select some code first.');
                return;
            }
            const code  = editor.document.getText(editor.selection);
            const panel = ChatPanel.createOrShow(context.extensionUri);
            panel.chat('Explain this code clearly and thoroughly:', code);
        })
    );

    // ── Refactor selected code ───────────────────────────────────────────
    context.subscriptions.push(
        vscode.commands.registerCommand('mano-ai.refactorCode', () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor || editor.selection.isEmpty) {
                vscode.window.showWarningMessage('Mano AI: Select some code first.');
                return;
            }
            const code  = editor.document.getText(editor.selection);
            const panel = ChatPanel.createOrShow(context.extensionUri);
            panel.chat('Refactor and improve this code. Provide the full improved code and explain what optimizations were made:', code);
        })
    );

    // ── Write unit tests ─────────────────────────────────────────────────
    context.subscriptions.push(
        vscode.commands.registerCommand('mano-ai.writeTests', () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor || editor.selection.isEmpty) {
                vscode.window.showWarningMessage('Mano AI: Select some code first.');
                return;
            }
            const code  = editor.document.getText(editor.selection);
            const panel = ChatPanel.createOrShow(context.extensionUri);
            panel.chat('Write comprehensive, complete unit tests covering edge cases for this code:', code);
        })
    );

    // ── Find & fix bugs ──────────────────────────────────────────────────
    context.subscriptions.push(
        vscode.commands.registerCommand('mano-ai.fixCode', () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor || editor.selection.isEmpty) {
                vscode.window.showWarningMessage('Mano AI: Select some code first.');
                return;
            }
            const code  = editor.document.getText(editor.selection);
            const panel = ChatPanel.createOrShow(context.extensionUri);
            panel.chat('Find all bugs, potential race conditions, or edge case failures in this code. Explain each bug and provide the corrected version:', code);
        })
    );

    // ── Add inline documentation ─────────────────────────────────────────
    context.subscriptions.push(
        vscode.commands.registerCommand('mano-ai.addDocs', () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor || editor.selection.isEmpty) {
                vscode.window.showWarningMessage('Mano AI: Select some code first.');
                return;
            }
            const code  = editor.document.getText(editor.selection);
            const panel = ChatPanel.createOrShow(context.extensionUri);
            panel.chat('Add complete inline documentation, comments, and JSDoc/docstrings to this code:', code);
        })
    );
}

export function deactivate() {}
