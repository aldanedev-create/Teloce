import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';

const created: { args: unknown[]; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = [];
vi.mock('vscode-languageclient/node', () => ({
  LanguageClient: class {
    start = vi.fn(async () => {
      if ((globalThis as { __failStart?: boolean }).__failStart) throw new Error('boom');
    });
    stop = vi.fn(async () => {});
    constructor(...args: unknown[]) {
      created.push({ args, start: this.start, stop: this.stop });
    }
  },
}));

import { SERVER_SELECTOR, TeloceServer, firstWorkingPython } from './client.js';

let settings: Record<string, unknown>;
const log = vi.fn();
const python = (command: string) => ({ command, args: [] as string[] });

beforeEach(() => {
  created.length = 0;
  log.mockReset();
  settings = {};
  vi.mocked(vscode.workspace.getConfiguration).mockImplementation(((section?: string) => ({
    get: (k: string, d?: unknown) => (`${section}.${k}` in settings ? settings[`${section}.${k}`] : d),
    update: vi.fn(),
    inspect: vi.fn(),
  })) as never);
  (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = [{ uri: vscode.Uri.file('/w') }];
});

const server = (probe: (p: { command: string }) => Promise<boolean> = async () => true) =>
  new TeloceServer({ extensionPath: '/ext', log, probe: probe as never });

describe('firstWorkingPython', () => {
  it('returns the first interpreter that runs', async () => {
    const found = await firstWorkingPython([python('a'), python('b'), python('c')], async (p) => p.command !== 'a');
    expect(found?.command).toBe('b');
  });
  it('is undefined when none run, or none were given', async () => {
    expect(await firstWorkingPython([python('a')], async () => false)).toBeUndefined();
    expect(await firstWorkingPython([], async () => true)).toBeUndefined();
  });
});

describe('TeloceServer', () => {
  it('launches the bundled server script with the first working Python, in the workspace', async () => {
    settings['teloce.python.path'] = '/venv/bin/python';
    await server().start();

    expect(created).toHaveLength(1);
    const [id, name, serverOptions, clientOptions] = created[0].args as [string, string, any, any];
    expect(id).toBe('teloce');
    expect(name).toBe('Teloce Language Server');
    expect(serverOptions.command).toBe('/venv/bin/python');
    expect(serverOptions.args.at(-1).replace(/\\/g, '/')).toBe('/ext/python/teloce_ls.py');
    expect(serverOptions.options.cwd).toBe('/w');
    expect(serverOptions.options.env).toMatchObject({ PYTHONUTF8: '1' });
    expect(clientOptions.documentSelector).toEqual(SERVER_SELECTOR);
    expect(created[0].start).toHaveBeenCalledOnce();
  });

  it('serves .vel files and .html files only', () => {
    expect(SERVER_SELECTOR).toEqual([{ language: 'teloce' }, { language: 'html', scheme: 'file' }]);
  });

  it('skips interpreters that do not run, and logs which one it used', async () => {
    settings['teloce.python.path'] = '/broken/python';
    await server(async (p) => p.command !== '/broken/python').start();
    expect((created[0].args[2] as { command: string }).command).not.toBe('/broken/python');
    expect(log.mock.calls.at(-1)![0]).toMatch(/language server running via .* \(.+\)/);
  });

  it('does not start, and says why, when there is no working Python', async () => {
    await server(async () => false).start();
    expect(created).toHaveLength(0);
    expect(log.mock.calls[0][0]).toContain('no working Python');
  });

  it('does not start when disabled in settings', async () => {
    settings['teloce.server.enable'] = false;
    await server().start();
    expect(created).toHaveLength(0);
  });

  it('does not start a second client if started twice', async () => {
    const s = server();
    await s.start();
    await s.start();
    expect(created).toHaveLength(1);
  });

  it('logs a start failure instead of throwing, and can start again later', async () => {
    (globalThis as { __failStart?: boolean }).__failStart = true;
    const s = server();
    await expect(s.start()).resolves.toBeUndefined();
    expect(log.mock.calls.at(-1)![0]).toBe('language server failed to start: boom');

    (globalThis as { __failStart?: boolean }).__failStart = false;
    await s.restart();
    expect(log.mock.calls.at(-1)![0]).toMatch(/language server running/);
  });

  it('restarts when the Python or server settings change', async () => {
    const s = server();
    s.register();
    await s.start();
    const onChange = vi.mocked(vscode.workspace.onDidChangeConfiguration).mock.calls.at(-1)![0] as (e: unknown) => void;
    const before = created.length;

    onChange({ affectsConfiguration: (x: string) => x === 'editor' });
    await s.start();
    expect(created.length).toBe(before); // unrelated setting

    onChange({ affectsConfiguration: (x: string) => x === 'teloce.python' });
    await s.start();
    expect(created.length).toBe(before + 1);
    expect(created[before - 1].stop).toHaveBeenCalled(); // the old server was stopped
  });

  it('stops the server when disposed', async () => {
    const s = server();
    await s.start();
    s.dispose();
    await new Promise((r) => setTimeout(r, 10));
    expect(created[0].stop).toHaveBeenCalled();
  });
});
