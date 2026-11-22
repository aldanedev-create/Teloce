import * as vscode from 'vscode';
import { isComponentDocument } from '../documents.js';
import { getContext, getHoverTarget } from './context.js';
import { candidatesFor, describeAttribute, describeFilter, describeMember, describeScriptKey, describeTag, type Candidate } from './lookup.js';
import { membersOfComponent } from './scriptMembers.js';

const KIND: Record<Candidate['kind'], vscode.CompletionItemKind> = {
  directive: vscode.CompletionItemKind.Keyword,
  event: vscode.CompletionItemKind.Event,
  attribute: vscode.CompletionItemKind.Property,
  modifier: vscode.CompletionItemKind.EnumMember,
  filter: vscode.CompletionItemKind.Function,
  tag: vscode.CompletionItemKind.Class,
  member: vscode.CompletionItemKind.Variable,
  keyword: vscode.CompletionItemKind.Keyword,
  snippet: vscode.CompletionItemKind.Snippet,
};

/** Completion and hover for teloce-py templates and component scripts. */
export class TeloceLanguageProvider implements vscode.CompletionItemProvider, vscode.HoverProvider {
  provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] {
    if (!isComponentDocument(document)) return [];
    if (vscode.workspace.getConfiguration('teloce.completion').get<boolean>('enable', true) === false) return [];

    const text = document.getText();
    const offset = document.offsetAt(position);
    const context = getContext(text, offset);
    if (context.kind === 'none') return [];

    const start = 'start' in context ? context.start : offset;
    const range = new vscode.Range(document.positionAt(start), position);

    return candidatesFor(context, membersOfComponent(text)).map((c, i) => {
      const item = new vscode.CompletionItem(c.label, KIND[c.kind]);
      item.detail = c.detail;
      item.documentation = new vscode.MarkdownString(c.documentation);
      item.sortText = String(i).padStart(4, '0');
      item.range = range;
      if (c.snippet) item.insertText = new vscode.SnippetString(c.snippet);
      return item;
    });
  }

  provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    if (!isComponentDocument(document)) return undefined;
    const text = document.getText();
    const target = getHoverTarget(text, document.offsetAt(position));
    if (!target) return undefined;

    const markdown =
      target.kind === 'attribute' ? describeAttribute(target.name)
      : target.kind === 'filter' ? describeFilter(target.name)
      : target.kind === 'tag' ? describeTag(target.name)
      : target.kind === 'script-key' ? describeScriptKey(target.name)
      : describeMember(target.name, membersOfComponent(text));
    if (!markdown) return undefined;

    return new vscode.Hover(new vscode.MarkdownString(markdown), new vscode.Range(document.positionAt(target.start), document.positionAt(target.end)));
  }
}
