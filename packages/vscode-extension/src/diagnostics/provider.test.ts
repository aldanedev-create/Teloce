import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { FakeDocument } from '../../__mocks__/fakeDocument';
import { createdCollections } from '../../__mocks__/vscode';
import type { CheckOutcome } from '../python/runner.js';
import { TeloceDiagnostics, describe as describeDiagnostic } from './provider.js';

const asDoc = (d: FakeDocument) => d as unknown as vscode.TextDocument;
const vel = (text: string, file = '/w/App.vel') => new FakeDocument(text, 'teloce', file);
const html = (text: string, file = '/w/Page.html') => new FakeDocument(text, 'html', file);

const COMPONENT = '<template>\n  <div>\n    <p>x\n</template>\n<script>\nexport default {};\n</script>\n';

const ok = (diagnostics: Partial<Record<'errors' | 'warnings' | 'info' | 'hints', unknown[]>> = {}, version = '0.3.1'): CheckOutcome =>
  ({ kind: 'ok', success: !(diagnostics.errors?.length), version, diagnostics: { errors: [], warnings: [], info: [], hints: [], ...diagnostics } }) as CheckOutcome;

let settings: Record<string, unknown>;
const setConfig = () =>
  vi.mocked(vscode.workspace.getConfiguration).mockImplementation(((section?: string) => ({
    get: (key: string, fallback?: unknown) => {
      const full = `${section}.${key}`;
      return full in settings ? settings[full] : fallback;
    },
    update: vi.fn(),
    inspect: vi.fn(),
  })) as never);

let run: ReturnType<typeof vi.fn>;
let provider: TeloceDiagnostics;
const collection = () => createdCollections[createdCollections.length - 1];
const published = (d: FakeDocument) => collection().get(d.uri as never) ?? [];

beforeEach(() => {
  createdCollections.length = 0;
  settings = {};
  setConfig();
  run = vi.fn(async () => ({ outcome: ok(), python: { command: 'python3', args: [] } }));
  vi.mocked(vscode.window.showWarningMessage).mockReset();
  vi.mocked(vscode.commands.executeCommand).mockClear();
  vi.mocked(vscode.env.clipboard.writeText).mockClear();
  vi.mocked(vscode.workspace.getWorkspaceFolder).mockReturnValue({ uri: vscode.Uri.file('/w') } as never);
  (vscode.workspace as { textDocuments: unknown[] }).textDocuments = [];
  provider = new TeloceDiagnostics({ scriptPath: '/ext/python/check.py', run: run as never, platform: 'linux' });
});
afterEach(() => {
  provider.dispose();
  vi.useRealTimers();
});

describe('describe()', () => {
  it('appends suggestions and notes the way the CLI prints them', () => {
    expect(describeDiagnostic({ message: 'Bad', suggestions: ['Do this', 'Or that'], notes: ['FYI'] })).toBe(
      'Bad\nFix: Do this\nFix: Or that\nNote: FYI'
    );
  });
  it('is just the message when there is nothing to add', () => {
    expect(describeDiagnostic({ message: 'Bad' })).toBe('Bad');
  });
});

describe('publishing compiler diagnostics', () => {
  it('maps teloce-py errors to the right place, with code, source and severity', async () => {
    run.mockResolvedValue({
      outcome: ok({ errors: [{ message: 'Missing closing tag </p>', code: 'E1001', line: null, column: null }] }),
      python: { command: 'python3', args: [] },
    });
    const d = vel(COMPONENT);
    expect(await provider.check(asDoc(d))).toBe(1);

    const [diag] = published(d);
    expect(diag.message).toBe('Missing closing tag </p>');
    expect(diag.code).toBe('E1001');
    expect(diag.source).toBe('teloce');
    expect(diag.severity).toBe(vscode.DiagnosticSeverity.Error);
    expect(d.getText(diag.range as never)).toBe('<p');
  });

  it('maps warnings, and keeps suggestions in the message', async () => {
    run.mockResolvedValue({
      outcome: ok({ warnings: [{ message: 'Careful', code: 'W1', suggestions: ['Try X'] }] }),
      python: { command: 'python3', args: [] },
    });
    const d = vel(COMPONENT);
    await provider.check(asDoc(d));
    const [diag] = published(d);
    expect(diag.severity).toBe(vscode.DiagnosticSeverity.Warning);
    expect(diag.message).toBe('Careful\nFix: Try X');
  });

  it('hides info and hints by default, shows them when asked', async () => {
    run.mockResolvedValue({
      outcome: ok({ info: [{ message: 'i', code: 'I3001' }], hints: [{ message: 'h' }] }),
      python: { command: 'python3', args: [] },
    });
    const d = vel(COMPONENT);
    await provider.check(asDoc(d));
    expect(published(d).filter((x) => x.source === 'teloce' && (x.code === 'I3001' || x.message === 'h'))).toEqual([]);

    settings['teloce.diagnostics.level'] = 'hint';
    await provider.check(asDoc(d));
    const sev = published(d).map((x) => x.severity);
    expect(sev).toEqual(expect.arrayContaining([vscode.DiagnosticSeverity.Information, vscode.DiagnosticSeverity.Hint]));
  });

  it('can be limited to errors only', async () => {
    run.mockResolvedValue({
      outcome: ok({ errors: [{ message: 'e' }], warnings: [{ message: 'w' }] }),
      python: { command: 'python3', args: [] },
    });
    settings['teloce.diagnostics.level'] = 'error';
    const d = vel('<template><li v-for="a in b">x</li></template>');
    await provider.check(asDoc(d));
    expect(published(d).map((x) => x.message)).toEqual(['e']); // lint warning also hidden
  });

  it('passes the live text, the file name and the workspace as cwd', async () => {
    const d = vel(COMPONENT, '/w/ui/App.vel');
    await provider.check(asDoc(d));
    expect(run).toHaveBeenCalledWith({ source: COMPONENT, filename: '/w/ui/App.vel' }, expect.any(Array), {
      scriptPath: '/ext/python/check.py',
      cwd: '/w',
    });
  });

  it('uses the file\'s folder when there is no workspace', async () => {
    vi.mocked(vscode.workspace.getWorkspaceFolder).mockReturnValue(undefined as never);
    await provider.check(asDoc(vel(COMPONENT, '/loose/dir/App.vel')));
    expect(run.mock.calls[0][2].cwd).toBe('/loose/dir');
  });

  it('checks component-style .html files, but never page shells', async () => {
    const component = html('<template><p/></template>');
    await provider.check(asDoc(component));
    expect(run).toHaveBeenCalledOnce();

    run.mockClear();
    const shell = html('<!doctype html><html><body>{% block x %}{% endblock %}</body></html>');
    expect(await provider.check(asDoc(shell))).toBe(0);
    expect(run).not.toHaveBeenCalled();
  });

  it('clears results for a file that stopped being a component', async () => {
    run.mockResolvedValue({ outcome: ok({ errors: [{ message: 'e' }] }), python: { command: 'python3', args: [] } });
    const d = html('<template><p/></template>');
    await provider.check(asDoc(d));
    expect(published(d)).toHaveLength(1);
    d.setText('<p>just html</p>');
    await provider.check(asDoc(d));
    expect(collection().get(d.uri as never)).toBeUndefined();
  });
});

describe('lint checks (same rules as `teloce lint`)', () => {
  const LOOP = '<template><li v-for="a in b">x</li></template>\n<script>export default {};</script>';

  it('are included next to compiler diagnostics', async () => {
    const d = vel(LOOP);
    await provider.check(asDoc(d));
    const [diag] = published(d);
    expect(diag.code).toBe('teloce-lint/for-key');
    expect(diag.severity).toBe(vscode.DiagnosticSeverity.Warning);
    expect(d.getText(diag.range as never)).toBe('v-for');
  });

  it('can be switched off', async () => {
    settings['teloce.diagnostics.lint'] = false;
    expect(await provider.check(asDoc(vel(LOOP)))).toBe(0);
  });

  it('still run when Python is missing', async () => {
    run.mockResolvedValue({ outcome: { kind: 'python_missing', detail: 'x' } });
    expect(await provider.check(asDoc(vel(LOOP)))).toBe(1);
  });

  it('still run when teloce-py is not installed', async () => {
    run.mockResolvedValue({ outcome: { kind: 'teloce_missing', detail: 'x' }, python: { command: 'python3', args: [] } });
    expect(await provider.check(asDoc(vel(LOOP)))).toBe(1);
  });
});

describe('settings', () => {
  it('does nothing and clears results when teloce.validate.enable is off', async () => {
    run.mockResolvedValue({ outcome: ok({ errors: [{ message: 'e' }] }), python: { command: 'python3', args: [] } });
    const d = vel(COMPONENT);
    await provider.check(asDoc(d));
    expect(published(d)).toHaveLength(1);

    settings['teloce.validate.enable'] = false;
    run.mockClear();
    expect(await provider.check(asDoc(d))).toBe(0);
    expect(run).not.toHaveBeenCalled();
    expect(collection().get(d.uri as never)).toBeUndefined();
  });

  it('is bypassed by an explicit check (the Teloce: Check command)', async () => {
    settings['teloce.validate.enable'] = false;
    expect(await provider.check(asDoc(vel('<template><li v-for="a in b">x</li></template>')), true)).toBe(1);
  });

  it('puts the teloce.python.path setting first, then the Python extension, then defaults', async () => {
    settings['teloce.python.path'] = '/venv/bin/python';
    const withExt = new TeloceDiagnostics({
      scriptPath: '/s',
      run: run as never,
      platform: 'linux',
      pythonExtensionPath: async () => '/ext/python',
    });
    await withExt.check(asDoc(vel(COMPONENT)));
    expect(run.mock.calls[0][1].map((c: { command: string }) => c.command)).toEqual(['/venv/bin/python', '/ext/python', 'python3', 'python']);
    withExt.dispose();
  });

  it('survives the Python extension lookup failing', async () => {
    const p = new TeloceDiagnostics({ scriptPath: '/s', run: run as never, platform: 'linux', pythonExtensionPath: async () => { throw new Error('x'); } });
    await expect(p.check(asDoc(vel(COMPONENT)))).resolves.toBeTypeOf('number');
    p.dispose();
  });

  it('tries the interpreter that worked last time first', async () => {
    run.mockResolvedValue({ outcome: ok(), python: { command: 'python', args: [] } });
    const d = vel(COMPONENT);
    await provider.check(asDoc(d));
    await provider.check(asDoc(d));
    expect(run.mock.calls[1][1][0].command).toBe('python');
  });
});

describe('when Python or teloce-py is missing', () => {
  it('explains a missing teloce-py once, with a way to fix it', async () => {
    run.mockResolvedValue({ outcome: { kind: 'teloce_missing', detail: "No module named 'teloce'" }, python: { command: '/venv/bin/python', args: [] } });
    const warn = vi.mocked(vscode.window.showWarningMessage);
    warn.mockResolvedValue('Copy install command' as never);

    await provider.check(asDoc(vel(COMPONENT)));
    await provider.check(asDoc(vel(COMPONENT, '/w/B.vel')));

    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toContain('/venv/bin/python');
    expect(warn.mock.calls[0][0]).toContain('pip install teloce-py');
    await Promise.resolve();
    await Promise.resolve();
    expect(vscode.env.clipboard.writeText).toHaveBeenCalledWith('pip install teloce-py');
    expect(provider.status).toMatchObject({ state: 'teloce_missing' });
  });

  it('opens the right setting when asked', async () => {
    run.mockResolvedValue({ outcome: { kind: 'python_missing', detail: 'x' } });
    vi.mocked(vscode.window.showWarningMessage).mockResolvedValue('Open Settings' as never);
    await provider.check(asDoc(vel(COMPONENT)));
    await Promise.resolve();
    await Promise.resolve();
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith('workbench.action.openSettings', 'teloce.python.path');
    expect(provider.status.state).toBe('python_missing');
  });

  it('does not nag about a failure it cannot help with, but records it', async () => {
    run.mockResolvedValue({ outcome: { kind: 'failed', detail: 'timed out' } });
    await provider.check(asDoc(vel(COMPONENT)));
    expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
    expect(provider.status).toEqual({ state: 'failed', detail: 'timed out' });
  });

  it('reports ok with the teloce-py version, and notifies listeners', async () => {
    const seen: unknown[] = [];
    provider.onStatus((s) => seen.push(s));
    await provider.check(asDoc(vel(COMPONENT)));
    expect(provider.status).toEqual({ state: 'ok', version: '0.3.1' });
    expect(seen).toEqual([{ state: 'ok', version: '0.3.1' }]);
  });
});

describe('staying correct while you type', () => {
  it('discards a result computed for older text and checks again', async () => {
    vi.useFakeTimers();
    const d = vel(COMPONENT);
    let release!: () => void;
    run.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve({ outcome: ok({ errors: [{ message: 'stale' }] }), python: { command: 'python3', args: [] } })))
    );
    const first = provider.check(asDoc(d));
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    d.setText(COMPONENT + '\n<!-- edit -->'); // typed while Python was busy
    release();
    await first;

    expect(published(d).map((x) => x.message)).not.toContain('stale');
    run.mockResolvedValue({ outcome: ok({ errors: [{ message: 'fresh' }] }), python: { command: 'python3', args: [] } });
    await vi.advanceTimersByTimeAsync(10);
    expect(published(d).map((x) => x.message)).toContain('fresh');
  });

  it('does not start a second run for the same file while one is in flight', async () => {
    const d = vel(COMPONENT);
    let release!: () => void;
    run.mockImplementationOnce(() => new Promise((r) => (release = () => r({ outcome: ok(), python: { command: 'python3', args: [] } }))));
    const a = provider.check(asDoc(d));
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    await provider.check(asDoc(d));
    expect(run).toHaveBeenCalledOnce();
    release();
    await a;
  });

  it('checks different files independently', async () => {
    await Promise.all([provider.check(asDoc(vel(COMPONENT, '/w/A.vel'))), provider.check(asDoc(vel(COMPONENT, '/w/B.vel')))]);
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe('events', () => {
  const handler = (ev: unknown) => vi.mocked(ev as never).mock.calls.at(-1)![0] as (arg: unknown) => void;

  beforeEach(() => {
    for (const ev of [
      vscode.workspace.onDidOpenTextDocument,
      vscode.workspace.onDidChangeTextDocument,
      vscode.workspace.onDidSaveTextDocument,
      vscode.workspace.onDidCloseTextDocument,
      vscode.workspace.onDidChangeConfiguration,
    ]) vi.mocked(ev as never).mockClear();
  });

  it('checks every open component when it starts', async () => {
    vi.useFakeTimers();
    (vscode.workspace as { textDocuments: unknown[] }).textDocuments = [vel(COMPONENT, '/w/A.vel'), html('<template/>', '/w/B.html'), new FakeDocument('x', 'python', '/w/c.py')];
    provider.register();
    await vi.advanceTimersByTimeAsync(5);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('debounces typing (600 ms) but checks on open and on save straight away', async () => {
    vi.useFakeTimers();
    provider.register();
    const d = vel(COMPONENT);

    handler(vscode.workspace.onDidChangeTextDocument)({ document: d });
    await vi.advanceTimersByTimeAsync(300);
    handler(vscode.workspace.onDidChangeTextDocument)({ document: d });
    await vi.advanceTimersByTimeAsync(500);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(150);
    expect(run).toHaveBeenCalledTimes(1);

    handler(vscode.workspace.onDidSaveTextDocument)(d);
    await vi.advanceTimersByTimeAsync(5);
    expect(run).toHaveBeenCalledTimes(2);

    handler(vscode.workspace.onDidOpenTextDocument)(vel(COMPONENT, '/w/Other.vel'));
    await vi.advanceTimersByTimeAsync(5);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('does not let one file\'s typing cancel another file\'s check', async () => {
    vi.useFakeTimers();
    provider.register();
    const a = vel(COMPONENT, '/w/A.vel');
    const b = vel(COMPONENT, '/w/B.vel');
    handler(vscode.workspace.onDidChangeTextDocument)({ document: a });
    await vi.advanceTimersByTimeAsync(100);
    handler(vscode.workspace.onDidChangeTextDocument)({ document: b });
    await vi.advanceTimersByTimeAsync(700);
    const files = run.mock.calls.map((c) => c[0].filename).sort();
    expect(files).toEqual(['/w/A.vel', '/w/B.vel']);
  });

  it('ignores page shells and other languages', async () => {
    vi.useFakeTimers();
    provider.register();
    handler(vscode.workspace.onDidOpenTextDocument)(html('<!doctype html><html></html>'));
    handler(vscode.workspace.onDidOpenTextDocument)(new FakeDocument('x', 'python', '/w/a.py'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).not.toHaveBeenCalled();
  });

  it('clears results and cancels pending work when a file closes', async () => {
    vi.useFakeTimers();
    run.mockResolvedValue({ outcome: ok({ errors: [{ message: 'e' }] }), python: { command: 'python3', args: [] } });
    provider.register();
    const d = vel(COMPONENT);
    await provider.check(asDoc(d));
    handler(vscode.workspace.onDidChangeTextDocument)({ document: d });
    handler(vscode.workspace.onDidCloseTextDocument)(d);
    await vi.advanceTimersByTimeAsync(1000);
    expect(collection().get(d.uri as never)).toBeUndefined();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('re-checks open files and forgets earlier warnings when settings change', async () => {
    vi.useFakeTimers();
    (vscode.workspace as { textDocuments: unknown[] }).textDocuments = [vel(COMPONENT)];
    provider.register();
    await vi.advanceTimersByTimeAsync(5);
    run.mockClear();

    handler(vscode.workspace.onDidChangeConfiguration)({ affectsConfiguration: (s: string) => s === 'files' });
    await vi.advanceTimersByTimeAsync(5);
    expect(run).not.toHaveBeenCalled();

    handler(vscode.workspace.onDidChangeConfiguration)({ affectsConfiguration: (s: string) => s === 'teloce' });
    await vi.advanceTimersByTimeAsync(5);
    expect(run).toHaveBeenCalledOnce();
  });

  it('disposes its listeners and collection', () => {
    const sub = { dispose: vi.fn() };
    vi.mocked(vscode.workspace.onDidOpenTextDocument).mockReturnValueOnce(sub as never);
    provider.register();
    const c = collection();
    provider.dispose();
    expect(sub.dispose).toHaveBeenCalled();
    expect(c.dispose).toHaveBeenCalled();
  });
});
