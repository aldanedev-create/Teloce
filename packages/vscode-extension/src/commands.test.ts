import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { FakeDocument } from '../__mocks__/fakeDocument';
import { registeredCommands } from '../__mocks__/vscode';
import { buildCliLine, findProjectRoot, registerCommands } from './commands.js';

describe('findProjectRoot', () => {
  const exists = (...files: string[]) => (p: string) => files.includes(p.replace(/\\/g, '/'));
  it('finds teloce.config.json in the file\'s folder or any parent', () => {
    expect(findProjectRoot('/w/app/ui/pages', '/w', exists('/w/app/teloce.config.json'))).toBe('/w/app');
    expect(findProjectRoot('/w/app', '/w', exists('/w/app/teloce.config.json'))).toBe('/w/app');
  });
  it('stops at the workspace folder and at the filesystem root', () => {
    expect(findProjectRoot('/w/app/ui', '/w/app', exists())).toBeUndefined();
    expect(findProjectRoot('/w/app/ui', undefined, exists())).toBeUndefined();
  });
  it('prefers the nearest config', () => {
    expect(findProjectRoot('/w/a/b', '/w', exists('/w/teloce.config.json', '/w/a/teloce.config.json'))).toBe('/w/a');
  });
});

describe('buildCliLine', () => {
  const py = { command: 'python3', args: [] as string[] };
  it('runs the CLI through the chosen Python', () => {
    expect(buildCliLine({ python: py, args: ['build'] })).toBe('python3 -m teloce build');
  });
  it('keeps interpreter arguments (py -3)', () => {
    expect(buildCliLine({ python: { command: 'py', args: ['-3'] }, args: ['lint', '--strict'] })).toBe('py -3 -m teloce lint --strict');
  });
  it('quotes a Python path with spaces, with the call operator for PowerShell', () => {
    const python = { command: 'C:\\My Python\\python.exe', args: [] };
    expect(buildCliLine({ python, shell: 'cmd.exe', args: ['dev'] })).toBe('"C:\\My Python\\python.exe" -m teloce dev');
    expect(buildCliLine({ python, shell: 'pwsh', args: ['dev'] })).toBe('& "C:\\My Python\\python.exe" -m teloce dev');
  });
  it('uses teloce.cli.command when set (e.g. uv run teloce)', () => {
    expect(buildCliLine({ override: ' uv run teloce ', python: py, args: ['doctor', '--verbose'] })).toBe('uv run teloce doctor --verbose');
  });
});

const ALL = ['teloce.validate', 'teloce.dev', 'teloce.build', 'teloce.buildRelease', 'teloce.watch', 'teloce.lint', 'teloce.lintStrict', 'teloce.typecheck', 'teloce.doctor', 'teloce.openDebugger'];
let settings: Record<string, unknown>;
let terminal: { show: ReturnType<typeof vi.fn>; sendText: ReturnType<typeof vi.fn>; name: string };
let check: ReturnType<typeof vi.fn>;
const run = (id: string) => registeredCommands.get(id)!();
const setEditor = (doc?: FakeDocument) => ((vscode.window as { activeTextEditor: unknown }).activeTextEditor = doc && { document: doc });

beforeEach(() => {
  registeredCommands.clear();
  settings = {};
  vi.mocked(vscode.workspace.getConfiguration).mockImplementation(((section?: string) => ({
    get: (k: string, d?: unknown) => (`${section}.${k}` in settings ? settings[`${section}.${k}`] : d),
    update: vi.fn(),
    inspect: vi.fn(),
  })) as never);
  terminal = { show: vi.fn(), sendText: vi.fn(), name: 'Teloce' };
  vi.mocked(vscode.window.createTerminal).mockReset().mockReturnValue(terminal as never);
  (vscode.window as { terminals: unknown[] }).terminals = [];
  vi.mocked(vscode.workspace.getWorkspaceFolder).mockReturnValue({ uri: vscode.Uri.file('/w') } as never);
  vi.mocked(vscode.window.showInformationMessage).mockClear();
  vi.mocked(vscode.window.showWarningMessage).mockClear();
  vi.mocked(vscode.commands.executeCommand).mockClear();
  setEditor(undefined);
  check = vi.fn(async () => 0);
  registerCommands({ subscriptions: [] } as never, { check } as never);
});

describe('registered commands', () => {
  it('registers every teloce-py command', () => {
    expect([...registeredCommands.keys()].sort()).toEqual([...ALL].sort());
  });
});

describe('CLI commands', () => {
  it.each([
    ['teloce.dev', 'dev'],
    ['teloce.build', 'build'],
    ['teloce.watch', 'watch'],
    ['teloce.lint', 'lint'],
    ['teloce.lintStrict', 'lint --strict'],
    ['teloce.typecheck', 'typecheck'],
    ['teloce.doctor', 'doctor --verbose'],
    ['teloce.buildRelease', 'build --out-dir dist --source-map --bundle --report'],
  ])('%s runs `teloce %s` in a Teloce terminal', async (id, args) => {
    await run(id);
    expect(terminal.show).toHaveBeenCalled();
    expect(terminal.sendText).toHaveBeenCalledWith(`python3 -m teloce ${args}`);
    expect(vscode.window.createTerminal).toHaveBeenCalledWith(expect.objectContaining({ name: 'Teloce' }));
  });

  it('opens teloce-py\'s debug dashboard with the configured host and port', async () => {
    await run('teloce.openDebugger');
    expect(terminal.sendText).toHaveBeenCalledWith('python3 -m teloce debug --host localhost --port 9000');
    settings['teloce.debugger.host'] = '127.0.0.1';
    settings['teloce.debugger.port'] = 9100;
    await run('teloce.openDebugger');
    expect(terminal.sendText).toHaveBeenLastCalledWith('python3 -m teloce debug --host 127.0.0.1 --port 9100');
  });

  it('uses the configured Python and CLI override', async () => {
    settings['teloce.python.path'] = '/venv/bin/python';
    await run('teloce.build');
    expect(terminal.sendText).toHaveBeenLastCalledWith('/venv/bin/python -m teloce build');
    settings['teloce.cli.command'] = 'uv run teloce';
    await run('teloce.build');
    expect(terminal.sendText).toHaveBeenLastCalledWith('uv run teloce build');
  });

  it('runs from the project folder (where teloce.config.json is)', async () => {
    setEditor(new FakeDocument('x', 'teloce', '/w/app/ui/App.vel'));
    // the real fs is used by default: nothing exists here, so it falls back to the workspace folder
    await run('teloce.dev');
    expect(vscode.window.createTerminal).toHaveBeenCalledWith(expect.objectContaining({ cwd: '/w' }));
  });

  it('reuses an existing Teloce terminal', async () => {
    const existing = { name: 'Teloce', show: vi.fn(), sendText: vi.fn() };
    (vscode.window as { terminals: unknown[] }).terminals = [{ name: 'bash' }, existing];
    await run('teloce.build');
    expect(vscode.window.createTerminal).not.toHaveBeenCalled();
    expect(existing.sendText).toHaveBeenCalledWith('python3 -m teloce build');
  });
});

describe('teloce.validate (Check File)', () => {
  it('asks for a component when none is open', async () => {
    await run('teloce.validate');
    expect(check).not.toHaveBeenCalled();
    expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(expect.stringContaining('open a .vel'));
  });

  it('does not check page shells', async () => {
    setEditor(new FakeDocument('<!doctype html><html></html>', 'html', '/w/page.html'));
    await run('teloce.validate');
    expect(check).not.toHaveBeenCalled();
  });

  it('checks with force (even if diagnostics are switched off) and reports a clean file', async () => {
    const doc = new FakeDocument('<template><p/></template>', 'teloce', '/w/a.vel');
    setEditor(doc);
    await run('teloce.validate');
    expect(check).toHaveBeenCalledWith(doc, true);
    expect(vscode.window.showInformationMessage).toHaveBeenCalledWith('Teloce: no problems found.');
    expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
  });

  it('reports problems and opens the Problems panel', async () => {
    check.mockResolvedValue(3);
    setEditor(new FakeDocument('<template/>', 'teloce', '/w/a.vel'));
    await run('teloce.validate');
    expect(vscode.window.showWarningMessage).toHaveBeenCalledWith('Teloce: 3 problems found.');
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith('workbench.actions.view.problems');
    check.mockResolvedValue(1);
    await run('teloce.validate');
    expect(vscode.window.showWarningMessage).toHaveBeenLastCalledWith('Teloce: 1 problem found.');
  });

  it('works for component-style .html', async () => {
    setEditor(new FakeDocument('<template><p/></template>', 'html', '/w/Page.html'));
    await run('teloce.validate');
    expect(check).toHaveBeenCalled();
  });
});
