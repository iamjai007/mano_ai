import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { exec } from 'child_process';

export interface ToolCallResult {
    tool: string;
    success: boolean;
    output: string;
    metadata?: Record<string, unknown>;
}

export class AgentTools {
    /**
     * Resolves the primary workspace folder path.
     */
    static getWorkspaceRoot(): string | undefined {
        const folders = vscode.workspace.workspaceFolders;
        if (folders && folders.length > 0) {
            return folders[0].uri.fsPath;
        }
        return undefined;
    }

    /**
     * Executes a shell command in the workspace directory.
     */
    static async executeCommand(command: string): Promise<ToolCallResult> {
        const root = this.getWorkspaceRoot();
        return new Promise((resolve) => {
            const options = {
                cwd: root || process.cwd(),
                timeout: 60000, // 60 second max per command
                maxBuffer: 1024 * 1024 * 10 // 10MB buffer
            };

            exec(command, options, (error, stdout, stderr) => {
                const combined = (stdout || '') + (stderr ? (stdout ? '\n' : '') + stderr : '');
                if (error) {
                    resolve({
                        tool: 'execute_command',
                        success: false,
                        output: combined.trim() || `Command failed with error: ${error.message}`,
                        metadata: { exitCode: error.code }
                    });
                } else {
                    resolve({
                        tool: 'execute_command',
                        success: true,
                        output: combined.trim() || '(Command executed successfully with no output)',
                        metadata: { exitCode: 0 }
                    });
                }
            });
        });
    }

    /**
     * Writes or creates a file in the workspace directory.
     */
    static async writeFile(relPath: string, content: string): Promise<ToolCallResult> {
        const root = this.getWorkspaceRoot();
        if (!root) {
            return {
                tool: 'write_file',
                success: false,
                output: 'No workspace folder open in VS Code. Please open a workspace.'
            };
        }

        try {
            const targetPath = path.isAbsolute(relPath) ? relPath : path.join(root, relPath);
            const parentDir = path.dirname(targetPath);

            await fs.promises.mkdir(parentDir, { recursive: true });
            await fs.promises.writeFile(targetPath, content, 'utf8');

            const lineCount = content.split('\n').length;
            return {
                tool: 'write_file',
                success: true,
                output: `Successfully wrote ${lineCount} lines to ${path.relative(root, targetPath)}`,
                metadata: { path: targetPath, lineCount, bytes: Buffer.byteLength(content, 'utf8') }
            };
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
                tool: 'write_file',
                success: false,
                output: `Failed to write file ${relPath}: ${msg}`
            };
        }
    }

    /**
     * Reads a file from the workspace.
     */
    static async readFile(relPath: string): Promise<ToolCallResult> {
        const root = this.getWorkspaceRoot();
        if (!root) {
            return {
                tool: 'read_file',
                success: false,
                output: 'No workspace folder open in VS Code.'
            };
        }

        try {
            const targetPath = path.isAbsolute(relPath) ? relPath : path.join(root, relPath);
            if (!fs.existsSync(targetPath)) {
                return {
                    tool: 'read_file',
                    success: false,
                    output: `File does not exist: ${relPath}`
                };
            }

            const content = await fs.promises.readFile(targetPath, 'utf8');
            return {
                tool: 'read_file',
                success: true,
                output: content,
                metadata: { path: targetPath, length: content.length }
            };
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
                tool: 'read_file',
                success: false,
                output: `Failed to read file ${relPath}: ${msg}`
            };
        }
    }

    /**
     * Lists files and folders in a workspace directory.
     */
    static async listFiles(relPath = '.'): Promise<ToolCallResult> {
        const root = this.getWorkspaceRoot();
        if (!root) {
            return {
                tool: 'list_files',
                success: false,
                output: 'No workspace folder open in VS Code.'
            };
        }

        try {
            const targetDir = path.isAbsolute(relPath) ? relPath : path.join(root, relPath);
            if (!fs.existsSync(targetDir)) {
                return {
                    tool: 'list_files',
                    success: false,
                    output: `Directory does not exist: ${relPath}`
                };
            }

            const entries = await fs.promises.readdir(targetDir, { withFileTypes: true });
            const list = entries
                .filter(e => !['node_modules', '.git', 'out', 'dist'].includes(e.name))
                .map(e => (e.isDirectory() ? `📁 ${e.name}/` : `📄 ${e.name}`));

            return {
                tool: 'list_files',
                success: true,
                output: list.length > 0 ? list.join('\n') : '(Directory is empty)',
                metadata: { count: list.length }
            };
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
                tool: 'list_files',
                success: false,
                output: `Failed to list directory: ${msg}`
            };
        }
    }

    /**
     * Specification of tools for Ollama API function calling.
     */
    static getOllamaTools() {
        return [
            {
                type: 'function',
                function: {
                    name: 'execute_command',
                    description: 'Execute a shell command (PowerShell / Bash) inside the project workspace. Use this to install dependencies, run tests, build the project, run scripts, or start processes.',
                    parameters: {
                        type: 'object',
                        properties: {
                            command: {
                                type: 'string',
                                description: 'The exact command line string to execute.'
                            }
                        },
                        required: ['command']
                    }
                }
            },
            {
                type: 'function',
                function: {
                    name: 'write_file',
                    description: 'Create or overwrite a file in the workspace. Automatically creates parent directories if needed.',
                    parameters: {
                        type: 'object',
                        properties: {
                            path: {
                                type: 'string',
                                description: 'Relative path of the file to create or overwrite (e.g. "src/index.js", "README.md").'
                            },
                            content: {
                                type: 'string',
                                description: 'The full text content to write into the file.'
                            }
                        },
                        required: ['path', 'content']
                    }
                }
            },
            {
                type: 'function',
                function: {
                    name: 'read_file',
                    description: 'Read the contents of a file from the workspace.',
                    parameters: {
                        type: 'object',
                        properties: {
                            path: {
                                type: 'string',
                                description: 'Relative path of the file to read.'
                            }
                        },
                        required: ['path']
                    }
                }
            },
            {
                type: 'function',
                function: {
                    name: 'list_files',
                    description: 'List all files and directories in a directory of the workspace.',
                    parameters: {
                        type: 'object',
                        properties: {
                            dir: {
                                type: 'string',
                                description: 'Relative directory path to list (defaults to "." for root).'
                            }
                        }
                    }
                }
            }
        ];
    }
}
