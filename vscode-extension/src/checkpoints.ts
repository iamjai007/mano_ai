import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

interface ManifestEntry {
    existed: boolean;
    backupRel: string | null;
}

export class CheckpointManager implements vscode.TextDocumentContentProvider {
    private readonly _rootDir: string;

    constructor(globalStorageFsPath: string) {
        this._rootDir = path.join(globalStorageFsPath, 'checkpoints');
        fs.mkdirSync(this._rootDir, { recursive: true });
    }

    private _turnDir(turnId: string): string {
        return path.join(this._rootDir, turnId.replace(/[^a-zA-Z0-9_-]/g, '_'));
    }

    snapshotFile(turnId: string, filePath: string): void {
        try {
            const dir = this._turnDir(turnId);
            fs.mkdirSync(dir, { recursive: true });
            const manifestPath = path.join(dir, 'manifest.json');
            let manifest: Record<string, ManifestEntry> = {};
            if (fs.existsSync(manifestPath)) {
                manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
            }
            if (manifest[filePath]) return; // Preserve pre-turn baseline only

            if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
                const hash = crypto.createHash('sha1').update(filePath).digest('hex');
                const backupName = `${hash}.bak`;
                fs.copyFileSync(filePath, path.join(dir, backupName));
                manifest[filePath] = { existed: true, backupRel: backupName };
            } else {
                manifest[filePath] = { existed: false, backupRel: null };
            }
            fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
        } catch { /* ignore snapshot failure cleanly */ }
    }

    getOriginalContent(turnId: string, filePath: string): string {
        try {
            const dir = this._turnDir(turnId);
            const manifestPath = path.join(dir, 'manifest.json');
            if (!fs.existsSync(manifestPath)) return '';
            const manifest: Record<string, ManifestEntry> = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
            const entry = manifest[filePath];
            if (!entry || !entry.existed || !entry.backupRel) return '';
            return fs.readFileSync(path.join(dir, entry.backupRel), 'utf8');
        } catch {
            return '';
        }
    }

    async restoreTurn(turnId: string, onlyFile?: string): Promise<string[]> {
        const dir = this._turnDir(turnId);
        const manifestPath = path.join(dir, 'manifest.json');
        if (!fs.existsSync(manifestPath)) return [];
        const manifest: Record<string, ManifestEntry> = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        const restored: string[] = [];
        const targets = onlyFile ? [onlyFile] : Object.keys(manifest);

        for (const fp of targets) {
            const entry = manifest[fp];
            if (!entry) continue;
            if (entry.existed && entry.backupRel) {
                fs.mkdirSync(path.dirname(fp), { recursive: true });
                fs.copyFileSync(path.join(dir, entry.backupRel), fp);
            } else if (fs.existsSync(fp)) {
                fs.rmSync(fp, { force: true });
            }
            restored.push(fp);
        }
        return restored;
    }

    async openNativeDiff(turnId: string, filePath: string): Promise<void> {
        const encoded = encodeURIComponent(filePath);
        const origUri = vscode.Uri.parse(`mano-checkpoint://${turnId}/orig?file=${encoded}`);
        const curUri = vscode.Uri.file(filePath);
        const title = `${path.basename(filePath)} (Checkpoint ↔ Current)`;
        await vscode.commands.executeCommand('vscode.diff', origUri, curUri, title);
    }

    provideTextDocumentContent(uri: vscode.Uri): string {
        const turnId = uri.authority;
        const params = new URLSearchParams(uri.query);
        const fp = decodeURIComponent(params.get('file') || '');
        return this.getOriginalContent(turnId, fp);
    }
}
