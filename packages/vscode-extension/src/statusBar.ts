import * as vscode from 'vscode';
import type { ToolStatus, TeloceDiagnostics } from './diagnostics/provider.js';

export function statusText(status: ToolStatus): { text: string; tooltip: string } {
  switch (status.state) {
    case 'ok': return { text: `$(check) Teloce${status.version ? ` ${status.version}` : ''}`, tooltip: 'teloce-py is checking this file. Click to run teloce doctor.' };
    case 'python_missing': return { text: '$(warning) Teloce: no Python', tooltip: 'Set "teloce.python.path" in settings.' };
    case 'teloce_missing': return { text: '$(warning) Teloce: not installed', tooltip: 'teloce-py is not installed for this Python: pip install teloce-py' };
    case 'failed': return { text: '$(error) Teloce: check failed', tooltip: status.detail };
    default: return { text: 'Teloce', tooltip: 'Open a .vel file to start checking.' };
  }
}

/** A status bar item showing whether teloce-py is wired up. */
export function registerStatusBar(context: vscode.ExtensionContext, diagnostics: TeloceDiagnostics): void {
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 50);
  item.command = 'teloce.doctor';
  const update = (status: ToolStatus) => {
    const s = statusText(status);
    item.text = s.text;
    item.tooltip = s.tooltip;
  };
  update(diagnostics.status);
  diagnostics.onStatus(update);

  const sync = (editor?: vscode.TextEditor) => {
    const id = editor?.document.languageId;
    if (id === 'teloce' || id === 'html') item.show();
    else item.hide();
  };
  context.subscriptions.push(item, vscode.window.onDidChangeActiveTextEditor((e) => sync(e)));
  sync(vscode.window.activeTextEditor);
}
