import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { FakeDocument } from '../__mocks__/fakeDocument';
import { TeloceLanguageMode, associationPatternFor, needsTeloceMode } from './languageMode.js';

const TS_COMPONENT = `<template><p/></template>\n<script lang="ts">\nimport type { Task } from './types';\nexport default {};\n</script>`;
const JS_COMPONENT = `<template><p/></template>\n<script>\nexport default {};\n</script>`;
const SHELL = `<!doctype html><html><body><script lang="ts">const x: number = 1;</script></body></html>`;

const html = (text: string, file = '/w/ui/pages/Dashboard.html') => new FakeDocument(text, 'html', file);
const as = (d: FakeDocument) => d as unknown as vscode.TextDocument;

const prompt = vi.mocked(vscode.window.showInformationMessage);
const setLanguage = vi.mocked(vscode.languages.setTextDocumentLanguage);
const setOpenDocs = (...docs: FakeDocument[]) => ((vscode.workspace as { textDocuments: unknown[] }).textDocuments = docs);

let configValues: Record<string, unknown>;
let filesUpdate: ReturnType<typeof vi.fn>;
let teloceUpdate: ReturnType<typeof vi.fn>;
let inspectResult: { workspaceValue?: Record<string, string>; globalValue?: Record<string, string> } | undefined;

beforeEach(() => {
  configValues = { suggestLanguageMode: true }; // the prompt is opt-in; these tests exercise it switched on
  filesUpdate = vi.fn(async () => {});
  teloceUpdate = vi.fn(async () => {});
  inspectResult = undefined;
  vi.mocked(vscode.workspace.getConfiguration).mockImplementation(((section?: string) =>
    section === 'files'
      ? { get: vi.fn(), update: filesUpdate, inspect: vi.fn(() => inspectResult) }
      : { get: (k: string, d?: unknown) => (k in configValues ? configValues[k] : d), update: teloceUpdate, inspect: vi.fn() }) as never);
  vi.mocked(vscode.workspace.getWorkspaceFolder).mockReturnValue({ uri: vscode.Uri.file('/w') } as never);
  vi.mocked(vscode.workspace.asRelativePath).mockImplementation(((u: { fsPath: string }) => u.fsPath.replace('/w/', '')) as never);
  prompt.mockReset();
  setLanguage.mockClear();
  filesUpdate.mockClear();
  setOpenDocs();
});

describe('needsTeloceMode', () => {
  it('is true for a component-style .html file with a TypeScript script', () => {
    expect(needsTeloceMode(as(html(TS_COMPONENT)))).toBe(true);
  });
  it('is true for a plain-JavaScript component too (highlighting and completion need Teloce mode)', () => {
    expect(needsTeloceMode(as(html(JS_COMPONENT)))).toBe(true);
  });
  it('is false for an HTML page shell, even with a TypeScript script', () => {
    expect(needsTeloceMode(as(html(SHELL)))).toBe(false);
  });
  it('is false for files already in Teloce mode, other languages and non-file documents', () => {
    expect(needsTeloceMode(as(new FakeDocument(TS_COMPONENT, 'teloce', '/w/a.vel')))).toBe(false);
    expect(needsTeloceMode(as(new FakeDocument(TS_COMPONENT, 'python', '/w/a.py')))).toBe(false);
    expect(needsTeloceMode(as(new FakeDocument(TS_COMPONENT, 'html', '/w/a.html', 'untitled')))).toBe(false);
  });
});

describe('associationPatternFor', () => {
  it.each([
    ['ui/pages', 'ui/pages/*.html'],
    ['ui\\pages', 'ui/pages/*.html'],
    ['ui/pages/', 'ui/pages/*.html'],
    ['', '*.html'],
    ['.', '*.html'],
  ])('%j -> %s', (dir, expected) => {
    expect(associationPatternFor(dir)).toBe(expected);
  });
});

describe('the prompt', () => {
  it('asks once for a component .html file, mentioning the false errors', async () => {
    const d = html(TS_COMPONENT);
    await new TeloceLanguageMode().consider(as(d));
    expect(prompt).toHaveBeenCalledOnce();
    expect(prompt.mock.calls[0][0]).toContain('Teloce syntax highlighting');
    expect(prompt.mock.calls[0].slice(1)).toEqual(['Switch to Teloce mode', 'Always for this folder', "Don't ask again"]);
  });

  it.each([
    ['an HTML page shell', SHELL],
    ['plain html', '<p>hello</p>'],
  ])('stays quiet for %s', async (_n, text) => {
    await new TeloceLanguageMode().consider(as(html(text)));
    expect(prompt).not.toHaveBeenCalled();
  });

  it('asks only once per folder per session', async () => {
    const mode = new TeloceLanguageMode();
    await mode.consider(as(html(TS_COMPONENT, '/w/ui/pages/A.html')));
    await mode.consider(as(html(TS_COMPONENT, '/w/ui/pages/B.html')));
    expect(prompt).toHaveBeenCalledOnce();
  });

  it('asks again for a different workspace folder', async () => {
    const mode = new TeloceLanguageMode();
    vi.mocked(vscode.workspace.getWorkspaceFolder).mockReturnValueOnce({ uri: vscode.Uri.file('/w1') } as never);
    await mode.consider(as(html(TS_COMPONENT, '/w1/A.html')));
    vi.mocked(vscode.workspace.getWorkspaceFolder).mockReturnValueOnce({ uri: vscode.Uri.file('/w2') } as never);
    await mode.consider(as(html(TS_COMPONENT, '/w2/B.html')));
    expect(prompt).toHaveBeenCalledTimes(2);
  });

  it('is off by default: .html files stay in VS Code\'s HTML mode', async () => {
    configValues = {};
    await new TeloceLanguageMode().consider(as(html(TS_COMPONENT)));
    expect(prompt).not.toHaveBeenCalled();
  });

  it('never asks when teloce.suggestLanguageMode is explicitly off', async () => {
    configValues.suggestLanguageMode = false;
    await new TeloceLanguageMode().consider(as(html(TS_COMPONENT)));
    expect(prompt).not.toHaveBeenCalled();
  });

  it('checks documents that are already open when it starts', () => {
    setOpenDocs(html(TS_COMPONENT));
    new TeloceLanguageMode().register();
    expect(prompt).toHaveBeenCalledOnce();
  });
});

describe('the buttons', () => {
  it('"Switch to Teloce mode" switches the open component files in that folder, and writes no settings', async () => {
    const a = html(TS_COMPONENT, '/w/ui/pages/A.html');
    const b = html(TS_COMPONENT, '/w/ui/pages/B.html');
    const plain = html(SHELL, '/w/ui/pages/shell.html');
    setOpenDocs(a, b, plain);
    prompt.mockResolvedValue('Switch to Teloce mode' as never);
    await new TeloceLanguageMode().consider(as(a));

    expect(setLanguage).toHaveBeenCalledTimes(2);
    expect(a.languageId).toBe('teloce');
    expect(b.languageId).toBe('teloce');
    expect(plain.languageId).toBe('html'); // a page shell is never switched
    expect(filesUpdate).not.toHaveBeenCalled();
  });

  it('"Always for this folder" saves a workspace file association and switches the file', async () => {
    const d = html(TS_COMPONENT);
    setOpenDocs(d);
    prompt.mockResolvedValue('Always for this folder' as never);
    await new TeloceLanguageMode().consider(as(d));

    expect(filesUpdate).toHaveBeenCalledWith('associations', { 'ui/pages/*.html': 'teloce' }, vscode.ConfigurationTarget.Workspace);
    expect(d.languageId).toBe('teloce');
  });

  it('keeps the associations you already have', async () => {
    inspectResult = { workspaceValue: { '*.tpl': 'html' } };
    const d = html(TS_COMPONENT);
    setOpenDocs(d);
    prompt.mockResolvedValue('Always for this folder' as never);
    await new TeloceLanguageMode().consider(as(d));
    expect(filesUpdate).toHaveBeenCalledWith('associations', { '*.tpl': 'html', 'ui/pages/*.html': 'teloce' }, expect.anything());
  });

  it('"Don\'t ask again" turns the setting off globally and changes nothing else', async () => {
    const d = html(TS_COMPONENT);
    setOpenDocs(d);
    prompt.mockResolvedValue("Don't ask again" as never);
    await new TeloceLanguageMode().consider(as(d));

    expect(teloceUpdate).toHaveBeenCalledWith('suggestLanguageMode', false, vscode.ConfigurationTarget.Global);
    expect(setLanguage).not.toHaveBeenCalled();
    expect(filesUpdate).not.toHaveBeenCalled();
  });

  it('dismissing the prompt changes nothing', async () => {
    const d = html(TS_COMPONENT);
    setOpenDocs(d);
    prompt.mockResolvedValue(undefined as never);
    await new TeloceLanguageMode().consider(as(d));
    expect(setLanguage).not.toHaveBeenCalled();
    expect(filesUpdate).not.toHaveBeenCalled();
    expect(teloceUpdate).not.toHaveBeenCalled();
  });

  it('a file in the workspace root is associated as *.html', async () => {
    vi.mocked(vscode.workspace.asRelativePath).mockReturnValue('' as never);
    const d = html(TS_COMPONENT, '/w/Dashboard.html');
    setOpenDocs(d);
    prompt.mockResolvedValue('Always for this folder' as never);
    await new TeloceLanguageMode().consider(as(d));
    expect(filesUpdate).toHaveBeenCalledWith('associations', { '*.html': 'teloce' }, expect.anything());
  });

  it('with no workspace folder, associates just that file globally', async () => {
    vi.mocked(vscode.workspace.getWorkspaceFolder).mockReturnValue(undefined as never);
    const d = html(TS_COMPONENT, '/loose/Dashboard.html');
    setOpenDocs(d);
    prompt.mockResolvedValue('Always for this folder' as never);
    await new TeloceLanguageMode().consider(as(d));
    expect(filesUpdate).toHaveBeenCalledWith('associations', { '/loose/Dashboard.html': 'teloce' }, vscode.ConfigurationTarget.Global);
  });
});

describe('dispose', () => {
  it('disposes its listeners', () => {
    const sub = { dispose: vi.fn() };
    vi.mocked(vscode.workspace.onDidOpenTextDocument).mockReturnValueOnce(sub as never);
    const mode = new TeloceLanguageMode();
    mode.register();
    mode.dispose();
    expect(sub.dispose).toHaveBeenCalled();
  });
});
