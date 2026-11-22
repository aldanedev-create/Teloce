/**
 * Commands that run teloce-py's own CLI (`teloce dev`, `build`, `lint`, ...)
 * in a terminal, plus "Teloce: Check File". The dev dashboard is teloce-py's
 * `teloce debug`; the extension only launches it.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { isComponentDocument } from './documents.js';
import { pythonCandidates, quoteForShell } from './python/interpreter.js';
import type { TeloceDiagnostics } from './diagnostics/provider.js';

export const CONFIG_FILE = 'teloce.config.json';

/** The folder holding teloce.config.json, searching upward from `start`. */
export function findProjectRoot(start: string, stopAt: string | undefined, exists: (p: string) => boolean = fs.existsSync): string | undefined {
  let dir = start;
  for (;;) {
    if (exists(path.join(dir, CONFIG_FILE))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir || (stopAt && dir === stopAt)) return undefined;
    dir = parent;
  }
}

/** Full shell line for `teloce <args>`. */
export function buildCliLine(opts: { override?: string; python: { command: string; args: string[] }; shell?: string; args: string[] }): string {
  const base = opts.override?.trim()
    ? opts.override.trim()
    : [quoteForShell(opts.python.command, opts.shell), ...opts.python.args, '-m', 'teloce'].join(' ');
  return [base, ...opts.args].join(' ');
}

interface CliCommand {
  id: string;
  args: (cfg: vscode.WorkspaceConfiguration) => string[];
}

const CLI: CliCommand[] = [
  { id: 'teloce.dev', args: () => ['dev'] },
  { id: 'teloce.build', args: () => ['build'] },
  { id: 'teloce.buildRelease', args: () => ['build', '--out-dir', 'dist', '--source-map', '--bundle', '--report'] },
  { id: 'teloce.watch', args: () => ['watch'] },
  { id: 'teloce.lint', args: () => ['lint'] },
  { id: 'teloce.lintStrict', args: () => ['lint', '--strict'] },
  { id: 'teloce.doctor', args: () => ['doctor', '--verbose'] },
  { id: 'teloce.typecheck', args: () => ['typecheck'] },
  {
    id: 'teloce.openDebugger',
    args: (cfg) => ['debug', '--host', String(cfg.get('host', 'localhost')), '--port', String(cfg.get('port', 9000))],
  },
];

export function registerCommands(context: vscode.ExtensionContext, diagnostics: TeloceDiagnostics, pythonFromExtension?: (r?: vscode.Uri) => Promise<string | undefined>): void {
  const run = async (cli: CliCommand) => {
    const editorUri = vscode.window.activeTextEditor?.document.uri;
    const folder = (editorUri && vscode.workspace.getWorkspaceFolder(editorUri)) || vscode.workspace.workspaceFolders?.[0];
    const start = editorUri ? path.dirname(editorUri.fsPath) : folder?.uri.fsPath;
    const cwd = (start && findProjectRoot(start, folder?.uri.fsPath)) ?? folder?.uri.fsPath ?? start;

    const settings = vscode.workspace.getConfiguration('teloce');
    const python = pythonCandidates({
      configured: settings.get<string>('python.path', ''),
      fromPythonExtension: await pythonFromExtension?.(editorUri).catch(() => undefined),
    })[0];

    const line = buildCliLine({
      override: settings.get<string>('cli.command', ''),
      python,
      shell: vscode.env.shell,
      args: cli.args(vscode.workspace.getConfiguration('teloce.debugger')),
    });

    const terminal = vscode.window.terminals?.find((t) => t.name === 'Teloce') ?? vscode.window.createTerminal({ name: 'Teloce', cwd });
    terminal.show();
    terminal.sendText(line);
  };

  for (const cli of CLI) context.subscriptions.push(vscode.commands.registerCommand(cli.id, () => run(cli)));

  // Check the current file with the teloce-py compiler and lint rules, on demand.
  context.subscriptions.push(
    vscode.commands.registerCommand('teloce.validate', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || !isComponentDocument(editor.document)) {
        vscode.window.showInformationMessage('Teloce: open a .vel file, or a component-style .html file, to check it.');
        return;
      }
      const problems = await diagnostics.check(editor.document, true);
      if (problems === 0) {
        vscode.window.showInformationMessage('Teloce: no problems found.');
      } else {
        vscode.window.showWarningMessage(`Teloce: ${problems} problem${problems === 1 ? '' : 's'} found.`);
        await vscode.commands.executeCommand('workbench.actions.view.problems');
      }
    })
  );
}
