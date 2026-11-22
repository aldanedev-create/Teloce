/**
 * Problems panel + squiggles for Teloce components, from teloce-py itself:
 *
 *   editor text --> python/check.py --> teloce-py compiler --> diagnostics
 *                                 \--> lint rules (same as `teloce lint`)
 *
 * So the editor reports what `teloce build` would. Works for `.vel` files and
 * for component-style `.html` files (teloce-py's "HTML mode").
 */

import * as path from 'node:path';
import * as vscode from 'vscode';
import { isComponentDocument } from '../documents.js';
import { pythonCandidates, type PythonCommand } from '../python/interpreter.js';
import {
  runCheckWithFallback,
  type CheckOutcome,
  type RawDiagnostic,
  type RawDiagnostics,
} from '../python/runner.js';
import { lintComponent } from './lint.js';
import { createLocator } from './locations.js';

export const DIAGNOSTIC_SOURCE = 'teloce';
const DEBOUNCE_MS = 600;

export type DiagnosticLevel = 'error' | 'warning' | 'info' | 'hint';
const RANK: Record<DiagnosticLevel, number> = { error: 0, warning: 1, info: 2, hint: 3 };

export type ToolStatus =
  | { state: 'unknown' }
  | { state: 'ok'; version?: string }
  | { state: 'python_missing'; detail: string }
  | { state: 'teloce_missing'; detail: string }
  | { state: 'failed'; detail: string };

export interface DiagnosticsDeps {
  /** Absolute path of python/check.py. */
  scriptPath: string;
  /** Injectable for tests. */
  run?: typeof runCheckWithFallback;
  /** Interpreter selected in the Python extension, if any. */
  pythonExtensionPath?: (resource: vscode.Uri) => Promise<string | undefined>;
  platform?: NodeJS.Platform;
}

function severityOf(level: DiagnosticLevel): vscode.DiagnosticSeverity {
  const S = vscode.DiagnosticSeverity;
  return level === 'error' ? S.Error : level === 'warning' ? S.Warning : level === 'info' ? S.Information : S.Hint;
}

/** The compiler's message plus its suggested fixes and notes, CLI style. */
export function describe(d: RawDiagnostic): string {
  const lines = [d.message ?? 'Unknown diagnostic'];
  for (const fix of d.suggestions ?? []) lines.push(`Fix: ${fix}`);
  for (const note of d.notes ?? []) lines.push(`Note: ${note}`);
  return lines.join('\n');
}

export class TeloceDiagnostics implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection(DIAGNOSTIC_SOURCE);
  private readonly disposables: vscode.Disposable[] = [];
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly running = new Set<string>();
  private readonly dirty = new Set<string>();
  private readonly warned = new Set<string>();
  private readonly lastWorking = new Map<string, PythonCommand>();
  private listeners: ((status: ToolStatus) => void)[] = [];

  status: ToolStatus = { state: 'unknown' };

  constructor(private readonly deps: DiagnosticsDeps) {}

  /** Subscribe to tool status changes (used by the status bar). */
  onStatus(listener: (status: ToolStatus) => void): void {
    this.listeners.push(listener);
  }

  private setStatus(status: ToolStatus): void {
    this.status = status;
    for (const l of this.listeners) l(status);
  }

  register(): void {
    const d = this.disposables;
    d.push(
      this.collection,
      vscode.workspace.onDidOpenTextDocument((doc) => this.schedule(doc, 0)),
      vscode.workspace.onDidChangeTextDocument((e) => this.schedule(e.document, DEBOUNCE_MS)),
      vscode.workspace.onDidSaveTextDocument((doc) => this.schedule(doc, 0)),
      vscode.workspace.onDidCloseTextDocument((doc) => this.forget(doc)),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('teloce')) {
          this.warned.clear();
          this.lastWorking.clear();
          for (const doc of vscode.workspace.textDocuments) this.schedule(doc, 0);
        }
      })
    );
    for (const doc of vscode.workspace.textDocuments) this.schedule(doc, 0);
  }

  dispose(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    for (const x of this.disposables.splice(0)) x.dispose();
    this.listeners = [];
  }

  // -- settings -----------------------------------------------------------

  private setting<T>(section: string, key: string, fallback: T): T {
    return vscode.workspace.getConfiguration(section).get<T>(key, fallback) ?? fallback;
  }

  private get enabled(): boolean {
    return this.setting<boolean>('teloce.validate', 'enable', true) !== false;
  }

  private get level(): DiagnosticLevel {
    const v = this.setting<string>('teloce.diagnostics', 'level', 'warning');
    return v in RANK ? (v as DiagnosticLevel) : 'warning';
  }

  private get lintEnabled(): boolean {
    return this.setting<boolean>('teloce.diagnostics', 'lint', true) !== false;
  }

  // -- scheduling ---------------------------------------------------------

  private schedule(doc: vscode.TextDocument, delay: number): void {
    const key = doc.uri.toString();
    if (!isComponentDocument(doc)) {
      // It may have stopped being a component (e.g. <template> deleted).
      if (this.collection.has(doc.uri)) this.collection.delete(doc.uri);
      return;
    }
    const pending = this.timers.get(key);
    if (pending) clearTimeout(pending);
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        void this.check(doc);
      }, delay)
    );
  }

  private forget(doc: vscode.TextDocument): void {
    const key = doc.uri.toString();
    const pending = this.timers.get(key);
    if (pending) clearTimeout(pending);
    this.timers.delete(key);
    this.dirty.delete(key);
    this.collection.delete(doc.uri);
  }

  // -- the check ----------------------------------------------------------

  /**
   * Checks a document now and publishes the result. Returns how many problems
   * were published. `force` ignores `teloce.validate.enable` (explicit command).
   */
  async check(doc: vscode.TextDocument, force = false): Promise<number> {
    if (!isComponentDocument(doc)) {
      this.collection.delete(doc.uri);
      return 0;
    }
    if (!force && !this.enabled) {
      this.collection.delete(doc.uri);
      return 0;
    }

    const key = doc.uri.toString();
    if (this.running.has(key)) {
      this.dirty.add(key); // text changed mid-run: go again afterwards
      return this.collection.get(doc.uri)?.length ?? 0;
    }
    this.running.add(key);

    try {
      const version = doc.version;
      const text = doc.getText();
      const outcome = await this.compile(doc, text);

      // The document moved on while Python was running: this result is stale.
      if (doc.version !== version) {
        this.dirty.add(key);
        return this.collection.get(doc.uri)?.length ?? 0;
      }

      const diagnostics = this.build(doc, text, outcome);
      this.collection.set(doc.uri, diagnostics);
      return diagnostics.length;
    } catch (error) {
      console.error('[teloce] diagnostics failed:', error);
      return 0;
    } finally {
      this.running.delete(key);
      if (this.dirty.delete(key)) this.schedule(doc, 0);
    }
  }

  private async compile(doc: vscode.TextDocument, text: string): Promise<CheckOutcome> {
    const cwd = vscode.workspace.getWorkspaceFolder(doc.uri)?.uri.fsPath ?? path.dirname(doc.uri.fsPath);
    const configured = this.setting<string>('teloce.python', 'path', '');
    const fromExt = await this.deps.pythonExtensionPath?.(doc.uri).catch(() => undefined);

    let candidates = pythonCandidates({ configured, fromPythonExtension: fromExt, platform: this.deps.platform });
    const known = this.lastWorking.get(cwd);
    if (known) candidates = [known, ...candidates.filter((c) => c.command !== known.command)];

    const run = this.deps.run ?? runCheckWithFallback;
    const { outcome, python } = await run({ source: text, filename: doc.uri.fsPath }, candidates, {
      scriptPath: this.deps.scriptPath,
      cwd,
    });
    if (python && (outcome.kind === 'ok' || outcome.kind === 'teloce_missing')) this.lastWorking.set(cwd, python);

    this.report(outcome, python);
    return outcome;
  }

  /** Updates the status and tells the user once, with what to do about it. */
  private report(outcome: CheckOutcome, python?: PythonCommand): void {
    switch (outcome.kind) {
      case 'ok':
        this.setStatus({ state: 'ok', version: outcome.version });
        return;
      case 'python_missing':
        this.setStatus({ state: 'python_missing', detail: outcome.detail });
        this.tell('python', "Teloce couldn't find Python, so compiler diagnostics are off (lint checks still run).", ['Open Settings'], () =>
          vscode.commands.executeCommand('workbench.action.openSettings', 'teloce.python.path')
        );
        return;
      case 'teloce_missing': {
        this.setStatus({ state: 'teloce_missing', detail: outcome.detail });
        const which = python ? [python.command, ...python.args].join(' ') : 'Python';
        this.tell(
          'teloce',
          `teloce-py is not installed for ${which}, so compiler diagnostics are off (lint checks still run). Install it with: pip install teloce-py`,
          ['Copy install command', 'Open Settings'],
          (choice) =>
            choice === 'Copy install command'
              ? vscode.env.clipboard.writeText('pip install teloce-py')
              : vscode.commands.executeCommand('workbench.action.openSettings', 'teloce.python.path')
        );
        return;
      }
      case 'failed':
        this.setStatus({ state: 'failed', detail: outcome.detail });
        return;
    }
  }

  private tell(key: string, message: string, actions: string[], onChoice: (choice: string) => unknown): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    void Promise.resolve(vscode.window.showWarningMessage(message, ...actions)).then((choice) => {
      if (choice) void onChoice(choice as string);
    });
  }

  // -- building VS Code diagnostics ---------------------------------------

  private build(doc: vscode.TextDocument, text: string, outcome: CheckOutcome): vscode.Diagnostic[] {
    const out: vscode.Diagnostic[] = [];
    const max = RANK[this.level];
    const locator = createLocator(text);

    const add = (raw: RawDiagnostic, level: DiagnosticLevel) => {
      if (RANK[level] > max) return;
      const at = locator.locate(raw);
      const diagnostic = new vscode.Diagnostic(
        new vscode.Range(doc.positionAt(at.start), doc.positionAt(at.end)),
        describe(raw),
        severityOf(level)
      );
      diagnostic.source = DIAGNOSTIC_SOURCE;
      if (raw.code) diagnostic.code = raw.code;
      out.push(diagnostic);
    };

    if (outcome.kind === 'ok') {
      const d: RawDiagnostics = outcome.diagnostics;
      d.errors.forEach((x) => add(x, 'error'));
      d.warnings.forEach((x) => add(x, 'warning'));
      d.info.forEach((x) => add(x, 'info'));
      d.hints.forEach((x) => add(x, 'hint'));
    }

    if (this.lintEnabled && RANK.warning <= max) {
      for (const f of lintComponent(text)) {
        const diagnostic = new vscode.Diagnostic(
          new vscode.Range(doc.positionAt(f.start), doc.positionAt(f.end)),
          f.message,
          vscode.DiagnosticSeverity.Warning
        );
        diagnostic.source = DIAGNOSTIC_SOURCE;
        diagnostic.code = f.code;
        out.push(diagnostic);
      }
    }
    return out;
  }
}
