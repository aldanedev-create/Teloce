/**
 * Auto-closing tags for `.vel` files (VS Code does this for HTML itself, but
 * not for a custom language):
 *   typing `<div>`  ->  `<div>|</div>`
 *   typing `</`     ->  `</div>` for the innermost open tag
 */

import * as vscode from 'vscode';
import { scanBlocks } from './sfc/blocks.js';
import { scanTemplateTags } from './diagnostics/locations.js';

/** Open-tag names still unclosed at `offset`, innermost last. */
function openTagsBefore(text: string, from: number, to: number): string[] {
  const stack: string[] = [];
  for (const tag of scanTemplateTags(text, from, to)) {
    if (tag.end > to) break;
    if (tag.kind === 'open') stack.push(tag.name);
    else if (tag.kind === 'close') {
      const i = stack.map((n) => n.toLowerCase()).lastIndexOf(tag.name.toLowerCase());
      if (i !== -1) stack.length = i;
    }
  }
  return stack;
}

function templateAt(text: string, offset: number) {
  return scanBlocks(text).find((b) => b.tag === 'template' && offset >= b.contentStart && offset <= b.contentEnd);
}

/** Right after `>` was typed at offset-1: the tag name to close, if any. */
export function closingTagFor(text: string, offset: number): string | undefined {
  if (text[offset - 1] !== '>') return undefined;
  const template = templateAt(text, offset);
  if (!template) return undefined;

  const tag = scanTemplateTags(text, template.contentStart, template.contentEnd).find((t) => t.end === offset);
  if (!tag || tag.kind !== 'open') return undefined;
  if (text.slice(offset).toLowerCase().startsWith(`</${tag.name.toLowerCase()}`)) return undefined; // already closed
  return tag.name;
}

/** Right after `</` was typed: the innermost open tag to close. */
export function closeNameAt(text: string, offset: number): string | undefined {
  if (text.slice(offset - 2, offset) !== '</') return undefined;
  const template = templateAt(text, offset);
  if (!template) return undefined;
  return openTagsBefore(text, template.contentStart, offset - 2).pop();
}

export function registerAutoClose(): vscode.Disposable {
  return vscode.workspace.onDidChangeTextDocument((e) => {
    const doc = e.document;
    if (doc.languageId !== 'teloce') return;
    if (vscode.workspace.getConfiguration('teloce').get<boolean>('autoClosingTags', true) === false) return;
    if (e.contentChanges.length !== 1) return;

    const change = e.contentChanges[0];
    if (change.text !== '>' && change.text !== '/') return;
    if (change.rangeLength !== 0) return;

    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document !== doc) return;

    const text = doc.getText();
    const offset = doc.offsetAt(change.range.start) + 1;

    if (change.text === '>') {
      const name = closingTagFor(text, offset);
      if (name) void editor.insertSnippet(new vscode.SnippetString(`$0</${name}>`), doc.positionAt(offset));
    } else {
      const name = closeNameAt(text, offset);
      if (name) void editor.edit((b) => b.insert(doc.positionAt(offset), `${name}>`));
    }
  });
}
