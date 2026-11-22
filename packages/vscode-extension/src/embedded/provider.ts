/**
 * Forwards completion and hover inside a `.vel` template / style block to
 * VS Code's own HTML and CSS services (see virtual.ts).
 */

import * as path from 'node:path';
import * as vscode from 'vscode';
import { parseVirtualUri, regionAt, virtualContent, virtualUriParts, VIRTUAL_SCHEME, type Region } from './virtual.js';

export const FORWARD_TRIGGERS = ['<', '/', '=', '"', "'", ' ', ':', '-', '.', '#', '@'];

export class TeloceEmbedded implements vscode.CompletionItemProvider, vscode.HoverProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  private readonly disposables: vscode.Disposable[] = [];

  register(selector: vscode.DocumentSelector): void {
    this.disposables.push(
      this.changed,
      vscode.workspace.registerTextDocumentContentProvider(VIRTUAL_SCHEME, {
        onDidChange: this.changed.event,
        provideTextDocumentContent: (uri) => {
          const parsed = parseVirtualUri(uri.path, uri.query);
          if (!parsed) return '';
          const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === parsed.originalUri);
          return doc ? virtualContent(doc.getText(), parsed.region) : '';
        },
      }),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.document.languageId !== 'teloce') return;
        for (const region of ['html', 'css'] as Region[]) this.changed.fire(this.uriFor(e.document, region));
      }),
      vscode.languages.registerCompletionItemProvider(selector, this, ...FORWARD_TRIGGERS),
      vscode.languages.registerHoverProvider(selector, this)
    );
  }

  dispose(): void {
    for (const d of this.disposables.splice(0)) d.dispose();
  }

  private uriFor(doc: vscode.TextDocument, region: Region): vscode.Uri {
    const parts = virtualUriParts(doc.uri.toString(), path.basename(doc.uri.fsPath), region);
    return vscode.Uri.from({ scheme: VIRTUAL_SCHEME, path: parts.path, query: parts.query });
  }

  /** Only `.vel` files: .html files are in HTML mode and VS Code already handles them. */
  private target(doc: vscode.TextDocument, position: vscode.Position): vscode.Uri | undefined {
    if (doc.languageId !== 'teloce') return undefined;
    const region = regionAt(doc.getText(), doc.offsetAt(position));
    return region ? this.uriFor(doc, region) : undefined;
  }

  async provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken,
    context: vscode.CompletionContext
  ): Promise<vscode.CompletionItem[]> {
    if (vscode.workspace.getConfiguration('teloce.completion').get<boolean>('html', true) === false) return [];
    const uri = this.target(document, position);
    if (!uri) return [];
    try {
      const list = await vscode.commands.executeCommand<vscode.CompletionList>(
        'vscode.executeCompletionItemProvider',
        uri,
        position,
        context?.triggerCharacter
      );
      return list?.items ?? [];
    } catch {
      return [];
    }
  }

  async provideHover(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.Hover | undefined> {
    const uri = this.target(document, position);
    if (!uri) return undefined;
    try {
      const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', uri, position);
      return hovers?.[0];
    } catch {
      return undefined;
    }
  }
}
