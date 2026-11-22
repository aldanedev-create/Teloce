import { describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { registerStatusBar, statusText } from './statusBar.js';

describe('statusText', () => {
  it('shows the teloce-py version when everything works', () => {
    expect(statusText({ state: 'ok', version: '0.3.1' }).text).toBe('$(check) Teloce 0.3.1');
    expect(statusText({ state: 'ok' }).text).toBe('$(check) Teloce');
  });
  it('warns, with what to do, when Python or teloce-py is missing', () => {
    expect(statusText({ state: 'python_missing', detail: '' }).tooltip).toContain('teloce.python.path');
    expect(statusText({ state: 'teloce_missing', detail: '' }).tooltip).toContain('pip install teloce-py');
  });
  it('shows a failure with its detail, and a neutral state before the first check', () => {
    expect(statusText({ state: 'failed', detail: 'timed out' })).toMatchObject({ tooltip: 'timed out' });
    expect(statusText({ state: 'unknown' }).text).toBe('Teloce');
  });
});

describe('registerStatusBar', () => {
  it('shows for Teloce and HTML editors only, and follows status changes', () => {
    const item = { show: vi.fn(), hide: vi.fn(), dispose: vi.fn(), text: '', tooltip: '', command: '' };
    vi.mocked(vscode.window.createStatusBarItem).mockReturnValue(item as never);
    let listener: (s: unknown) => void = () => {};
    const diagnostics = { status: { state: 'unknown' }, onStatus: (l: typeof listener) => (listener = l) };
    (vscode.window as { activeTextEditor: unknown }).activeTextEditor = { document: { languageId: 'teloce' } };

    registerStatusBar({ subscriptions: [] } as never, diagnostics as never);
    expect(item.show).toHaveBeenCalled();
    expect(item.command).toBe('teloce.doctor');

    listener({ state: 'ok', version: '1.2.3' });
    expect(item.text).toBe('$(check) Teloce 1.2.3');

    (vscode.window as { activeTextEditor: unknown }).activeTextEditor = { document: { languageId: 'python' } };
    const cb = vi.mocked((vscode.window as never as { onDidChangeActiveTextEditor: ReturnType<typeof vi.fn> }).onDidChangeActiveTextEditor).mock.calls.at(-1)![0] as (e: unknown) => void;
    cb({ document: { languageId: 'python' } });
    expect(item.hide).toHaveBeenCalled();
  });
});
