import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { FakeDocument } from '../__mocks__/fakeDocument';
import { closeNameAt, closingTagFor, registerAutoClose } from './autoClose.js';

const tpl = (body: string) => `<template>\n${body}\n</template>\n<script>\nexport default {};\n</script>`;
/** Text with the cursor marked by `|`: returns [text, offset]. */
const at = (marked: string): [string, number] => [marked.replace('|', ''), marked.indexOf('|')];

describe('closingTagFor (after typing ">")', () => {
  it.each([
    ['<div>|', 'div'],
    ['<UserCard :user="u">|', 'UserCard'],
    ['<p class="a > b">|', 'p'], // a > inside a quoted attribute is not the end
    ['<ul><li>|', 'li'],
    ['<for each="x in xs">|', 'for'],
  ])('%s -> %s', (body, name) => {
    const [text, offset] = at(tpl(body.replace('|', '|')));
    expect(closingTagFor(text, offset)).toBe(name);
  });

  it.each([['<br>|'], ['<img src="a">|'], ['<input>|'], ['<Card />|'], ['<p/>|'], ['</div>|'], ['<div></div>|'.replace('</div>|', '|</div>')]])(
    'does not close %s',
    (body) => {
      const [text, offset] = at(tpl(body));
      expect(closingTagFor(text, offset)).toBeUndefined();
    }
  );

  it('does not close in the script or style, or after something that is not a tag', () => {
    const [script, so] = at('<template/>\n<script>\nif (a >| b) {}\n</script>');
    expect(closingTagFor(script, so)).toBeUndefined();
    const [text, o] = at(tpl('<p>{{ a >| b }}</p>'));
    expect(closingTagFor(text, o)).toBeUndefined();
  });
});

describe('closeNameAt (after typing "</")', () => {
  it('closes the innermost open tag', () => {
    const [text, o] = at(tpl('<div><ul><li>x</li></|'));
    expect(closeNameAt(text, o)).toBe('ul');
  });
  it('skips tags that are already closed, void and self-closing tags', () => {
    const [text, o] = at(tpl('<div><p>a</p><br><img src="x"><Card /></|'));
    expect(closeNameAt(text, o)).toBe('div');
  });
  it('is undefined when nothing is open, or outside the template', () => {
    const [a, ao] = at(tpl('<p>x</p></|'));
    expect(closeNameAt(a, ao)).toBeUndefined();
    const [b, bo] = at('<script>\nx = a </|\n</script>');
    expect(closeNameAt(b, bo)).toBeUndefined();
  });
  it('needs the </ to be there', () => {
    const [text, o] = at(tpl('<div>|'));
    expect(closeNameAt(text, o)).toBeUndefined();
  });
});

describe('registerAutoClose', () => {
  let handler: (e: unknown) => void;
  const editorFor = (doc: FakeDocument) => ({ document: doc, insertSnippet: vi.fn(), edit: vi.fn() });
  const change = (doc: FakeDocument, text: string, at: number) => ({
    document: doc,
    contentChanges: [{ text, rangeLength: 0, range: { start: doc.positionAt(at) } }],
  });

  beforeEach(() => {
    vi.mocked(vscode.workspace.onDidChangeTextDocument).mockClear();
    registerAutoClose();
    handler = vi.mocked(vscode.workspace.onDidChangeTextDocument).mock.calls.at(-1)![0] as never;
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (_k: string, d?: unknown) => d } as never);
    (vscode.window as { activeTextEditor: unknown }).activeTextEditor = undefined;
  });

  it('inserts the closing tag with the cursor between, when > is typed', () => {
    const doc = new FakeDocument(tpl('<div>'), 'teloce', '/w/a.vel');
    const editor = editorFor(doc);
    (vscode.window as { activeTextEditor: unknown }).activeTextEditor = editor;
    handler(change(doc, '>', doc.getText().indexOf('<div>') + 4));
    expect(editor.insertSnippet).toHaveBeenCalledOnce();
    expect((editor.insertSnippet.mock.calls[0][0] as { value: string }).value).toBe('$0</div>');
  });

  it('completes the name after </', () => {
    const doc = new FakeDocument(tpl('<section></'), 'teloce', '/w/a.vel');
    const editor = editorFor(doc);
    (vscode.window as { activeTextEditor: unknown }).activeTextEditor = editor;
    handler(change(doc, '/', doc.getText().indexOf('</') + 1));
    expect(editor.edit).toHaveBeenCalledOnce();
  });

  it('ignores .html files, pastes, multi-cursor edits, other characters and a disabled setting', () => {
    const html = new FakeDocument(tpl('<div>'), 'html', '/w/a.html');
    const vel = new FakeDocument(tpl('<div>'), 'teloce', '/w/a.vel');
    const editor = editorFor(vel);
    (vscode.window as { activeTextEditor: unknown }).activeTextEditor = editor;
    const gt = vel.getText().indexOf('<div>') + 4;

    handler(change(html, '>', gt));
    handler({ document: vel, contentChanges: [{ text: '>', rangeLength: 3, range: { start: vel.positionAt(gt) } }] }); // replaced text
    handler({ document: vel, contentChanges: [{ text: '>', rangeLength: 0, range: { start: vel.positionAt(gt) } }, { text: '>', rangeLength: 0, range: { start: vel.positionAt(1) } }] });
    handler(change(vel, 'x', gt));
    handler(change(vel, '<div>', gt));
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (k: string, d?: unknown) => (k === 'autoClosingTags' ? false : d) } as never);
    handler(change(vel, '>', gt));
    expect(editor.insertSnippet).not.toHaveBeenCalled();
    expect(editor.edit).not.toHaveBeenCalled();
  });

  it('does nothing when the edited document is not the active editor', () => {
    const doc = new FakeDocument(tpl('<div>'), 'teloce', '/w/a.vel');
    (vscode.window as { activeTextEditor: unknown }).activeTextEditor = editorFor(new FakeDocument('x', 'teloce', '/w/b.vel'));
    expect(() => handler(change(doc, '>', doc.getText().indexOf('<div>') + 4))).not.toThrow();
  });
});
