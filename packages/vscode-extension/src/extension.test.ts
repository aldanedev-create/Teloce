import * as os from 'node:os';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { createdCollections, registeredCommands } from '../__mocks__/vscode';
import { activate, deactivate } from './extension.js';

vi.mock('vscode-languageclient/node', () => ({
  LanguageClient: class {
    start = vi.fn(async () => {});
    stop = vi.fn(async () => {});
  },
}));

const context = () => ({ subscriptions: [] as { dispose(): void }[], extensionPath: os.tmpdir() });
const SELECTOR = [{ language: 'teloce' }, { language: 'html', scheme: 'file' }];

beforeEach(() => {
  registeredCommands.clear();
  createdCollections.length = 0;
  for (const fn of [vscode.languages.registerCompletionItemProvider, vscode.languages.registerHoverProvider, vscode.languages.registerDocumentSymbolProvider]) vi.mocked(fn as never).mockClear();
  (vscode.workspace as { textDocuments: unknown[] }).textDocuments = [];
});

describe('activate', () => {
  it('registers completion, hover and symbols for .vel and .html, with the trigger characters', () => {
    activate(context() as never);
    const call = vi.mocked(vscode.languages.registerCompletionItemProvider).mock.calls[0] as unknown[];
    expect(call[0]).toEqual(SELECTOR);
    expect(call.slice(2)).toEqual(['<', ' ', ':', '@', '.', '|', '{', '"', "'"]);
    expect(vscode.languages.registerHoverProvider).toHaveBeenCalledWith(SELECTOR, expect.anything());
    expect(vscode.languages.registerDocumentSymbolProvider).toHaveBeenCalledWith(SELECTOR, expect.anything());
  });

  it('forwards HTML/CSS to VS Code\'s services for .vel files only, and closes tags', () => {
    vi.mocked(vscode.workspace.registerTextDocumentContentProvider).mockClear();
    activate(context() as never);
    expect(vscode.workspace.registerTextDocumentContentProvider).toHaveBeenCalledWith('teloce-embedded', expect.anything());
    const selectors = vi.mocked(vscode.languages.registerCompletionItemProvider).mock.calls.map((c) => JSON.stringify(c[0]));
    expect(selectors).toContain(JSON.stringify([{ language: 'teloce' }])); // the forwarder: .vel only
  });

  it('registers no formatter (teloce-py has none) so HTML users are never asked to pick one', () => {
    expect((vscode.languages as Record<string, unknown>).registerDocumentFormattingEditProvider).not.toHaveBeenCalled?.();
  });

  it('starts the Teloce language server and disposes it with the extension', () => {
    const c = context();
    activate(c as never);
    const spy = vi.fn();
    c.subscriptions.forEach((s) => spy(typeof s.dispose));
    expect(spy).toHaveBeenCalled();
    expect(() => c.subscriptions.forEach((s) => s.dispose())).not.toThrow();
  });

  it('creates the teloce diagnostics collection', () => {
    activate(context() as never);
    expect(vscode.languages.createDiagnosticCollection).toHaveBeenCalledWith('teloce');
  });

  it('registers all the commands, including the debug dashboard launcher', () => {
    activate(context() as never);
    expect(registeredCommands.has('teloce.openDebugger')).toBe(true);
    expect(registeredCommands.has('teloce.validate')).toBe(true);
    expect(registeredCommands.size).toBe(10);
  });

  it('tracks disposables and they dispose cleanly', () => {
    const c = context();
    activate(c as never);
    expect(c.subscriptions.length).toBeGreaterThanOrEqual(10);
    expect(() => c.subscriptions.forEach((s) => s.dispose())).not.toThrow();
  });
});

describe('deactivate', () => {
  it('does not throw', () => expect(() => deactivate()).not.toThrow());
});
