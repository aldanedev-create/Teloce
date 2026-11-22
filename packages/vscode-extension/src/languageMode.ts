/**
 * Offers to switch component-style `.html` files to Teloce language mode.
 *
 * Why: highlighting, completion and hover are tied to the Teloce language, and
 * while VS Code thinks a file is "HTML" its built-in JavaScript checker runs on
 * every <script> (false errors on `<script lang="ts">`). An extension cannot
 * switch that checker off for one file; the clean fix is Teloce mode.
 *
 * We never change a language silently. We ask once per folder per session.
 */

import * as vscode from 'vscode';
import { isTeloceComponent } from './sfc/blocks.js';

const SWITCH = 'Switch to Teloce mode';
const ALWAYS = 'Always for this folder';
const NEVER = "Don't ask again";

/** A component-style .html file (never a full page shell) still in HTML mode. */
export function needsTeloceMode(doc: vscode.TextDocument): boolean {
  if (doc.languageId !== 'html' || doc.uri.scheme !== 'file') return false;
  return isTeloceComponent(doc.getText(), 'html');
}

/** Glob for `files.associations`: the file's folder, relative to the workspace. */
export function associationPatternFor(relativeDir: string): string {
  const dir = relativeDir.replace(/\\/g, '/').replace(/^\.\/?|\/$/g, '');
  return dir && dir !== '.' ? `${dir}/*.html` : '*.html';
}

export class TeloceLanguageMode implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  /** Folders already asked about in this session. */
  private readonly asked = new Set<string>();

  register(): void {
    this.disposables.push(
      vscode.workspace.onDidOpenTextDocument((doc) => void this.consider(doc)),
      vscode.window.onDidChangeActiveTextEditor?.((editor) => editor && void this.consider(editor.document)) ??
        { dispose() {} }
    );
    for (const doc of vscode.workspace.textDocuments) void this.consider(doc);
  }

  dispose(): void {
    for (const d of this.disposables.splice(0)) d.dispose();
  }

  private get enabled(): boolean {
    return vscode.workspace.getConfiguration('teloce').get<boolean>('suggestLanguageMode', false) === true;
  }

  private folderKey(doc: vscode.TextDocument): string {
    return vscode.workspace.getWorkspaceFolder(doc.uri)?.uri.fsPath ?? doc.uri.fsPath.replace(/[\\/][^\\/]*$/, '');
  }

  /** Asks about one document, if it needs it and we have not asked yet. */
  async consider(doc: vscode.TextDocument): Promise<void> {
    if (!this.enabled || !needsTeloceMode(doc)) return;

    const key = this.folderKey(doc);
    if (this.asked.has(key)) return;
    this.asked.add(key);

    const choice = await vscode.window.showInformationMessage(
      'This .html file is a Teloce component. In Teloce mode it gets Teloce syntax highlighting, completion and hover, ' +
        'and VS Code\'s HTML checker stops reporting false JavaScript errors on it (e.g. for <script lang="ts">). Switch to Teloce mode?',
      SWITCH,
      ALWAYS,
      NEVER
    );

    if (choice === SWITCH) {
      await this.switchOpenComponents(key);
    } else if (choice === ALWAYS) {
      await this.associateFolder(doc);
      await this.switchOpenComponents(key);
    } else if (choice === NEVER) {
      await vscode.workspace
        .getConfiguration('teloce')
        .update('suggestLanguageMode', false, vscode.ConfigurationTarget.Global);
    }
  }

  /** Switches every open component-style .html file in that folder. */
  private async switchOpenComponents(folderKey: string): Promise<void> {
    for (const doc of vscode.workspace.textDocuments) {
      if (needsTeloceMode(doc) && this.folderKey(doc) === folderKey) {
        await vscode.languages.setTextDocumentLanguage(doc, 'teloce');
      }
    }
  }

  /** Writes `files.associations` so the folder's .html files open in Teloce mode. */
  private async associateFolder(doc: vscode.TextDocument): Promise<void> {
    const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
    const dir = doc.uri.fsPath.replace(/[\\/][^\\/]*$/, '');
    const relative = folder ? vscode.workspace.asRelativePath(vscode.Uri.file(dir), false) : '';
    const pattern = folder ? associationPatternFor(relative) : doc.uri.fsPath.replace(/\\/g, '/');

    const files = vscode.workspace.getConfiguration('files');
    const inspected = files.inspect<Record<string, string>>('associations');
    const target = folder ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
    const existing = (folder ? inspected?.workspaceValue : inspected?.globalValue) ?? {};

    await files.update('associations', { ...existing, [pattern]: 'teloce' }, target);
  }
}
