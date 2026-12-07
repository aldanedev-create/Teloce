/**
 * Starts python/teloce_ls.py (the Teloce language server) and connects it to
 * VS Code. The server only needs *a* Python (not teloce-py), launched with the
 * same interpreter discovery as the rest of the extension, so it works in a
 * virtual environment.
 */

import { execFile } from 'node:child_process';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { LanguageClient, type LanguageClientOptions, type ServerOptions } from 'vscode-languageclient/node';
import { activatedEnvPython, findVirtualEnvPythons, pythonCandidates, type PythonCommand } from '../python/interpreter.js';
import { candidateRoots } from '../python/project.js';

export type Probe = (python: PythonCommand) => Promise<boolean>;

/** True if `python --version` runs. */
export const probePython: Probe = (python) =>
  new Promise((resolve) => {
    execFile(python.command, [...python.args, '--version'], { timeout: 4000, windowsHide: true }, (error) => resolve(!error));
  });

/** The first interpreter that actually runs. */
export async function firstWorkingPython(candidates: PythonCommand[], probe: Probe = probePython): Promise<PythonCommand | undefined> {
  for (const candidate of candidates) {
    if (await probe(candidate)) return candidate;
  }
  return undefined;
}

export interface ServerDeps {
  /** Folder of the extension (where python/teloce_ls.py lives). */
  extensionPath: string;
  pythonExtensionPath?: (resource?: vscode.Uri) => Promise<string | undefined>;
  log?: (message: string) => void;
  probe?: Probe;
}

export const SERVER_SELECTOR = [{ language: 'teloce' }, { language: 'html', scheme: 'file' }];

export class TeloceServer implements vscode.Disposable {
  private client: LanguageClient | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private starting: Promise<void> = Promise.resolve();

  constructor(private readonly deps: ServerDeps) {}

  /** Starts the server, and restarts it when the relevant settings change. */
  register(): void {
    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('teloce.server') || e.affectsConfiguration('teloce.python')) void this.restart();
      })
    );
    void this.start();
  }

  private get enabled(): boolean {
    return vscode.workspace.getConfiguration('teloce.server').get<boolean>('enable', true) !== false;
  }

  start(): Promise<void> {
    this.starting = this.starting.then(() => this.launch());
    return this.starting;
  }

  restart(): Promise<void> {
    this.starting = this.starting.then(async () => {
      await this.shutdown();
      await this.launch();
    });
    return this.starting;
  }

  private async launch(): Promise<void> {
    if (this.client || !this.enabled) return;
    const log = this.deps.log ?? (() => {});

    try {
      const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      const fromExt = await this.deps.pythonExtensionPath?.(folder ? vscode.Uri.file(folder) : undefined).catch(() => undefined);
      const roots = folder ? candidateRoots(path.join(folder, '_'), folder) : [];
      const candidates = pythonCandidates({
        configured: vscode.workspace.getConfiguration('teloce.python').get<string>('path', ''),
        fromPythonExtension: fromExt,
        virtualEnvs: findVirtualEnvPythons(roots),
        activatedEnv: activatedEnvPython(),
      });

      const python = await firstWorkingPython(candidates, this.deps.probe);
      if (!python) {
        log(`language server not started: no working Python (tried ${candidates.map((c) => c.command).join(', ')})`);
        return;
      }

      const serverOptions: ServerOptions = {
        command: python.command,
        args: [...python.args, path.join(this.deps.extensionPath, 'python', 'teloce_ls.py')],
        options: { cwd: folder, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } },
      };
      const clientOptions: LanguageClientOptions = {
        documentSelector: SERVER_SELECTOR,
        outputChannelName: 'Teloce Language Server',
      };

      const client = new LanguageClient('teloce', 'Teloce Language Server', serverOptions, clientOptions);
      this.client = client;
      await client.start();
      log(`language server running via ${[python.command, ...python.args].join(' ')} (${python.source ?? 'unknown source'})`);
    } catch (error) {
      this.client = undefined;
      log(`language server failed to start: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async shutdown(): Promise<void> {
    const client = this.client;
    this.client = undefined;
    try {
      await client?.stop();
    } catch {
      /* already stopped */
    }
  }

  dispose(): void {
    for (const d of this.disposables.splice(0)) d.dispose();
    void this.starting.then(() => this.shutdown());
  }
}
