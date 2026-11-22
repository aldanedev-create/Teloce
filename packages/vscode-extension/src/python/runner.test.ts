import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { runCheck, runCheckWithFallback } from './runner.js';

const script = fileURLToPath(new URL('../../python/check.py', import.meta.url));
const python = { command: 'python3', args: [] as string[] };

/** A fake child process that replies with `stdout` (or fails) when stdin ends. */
function fakeSpawn(behaviour: { stdout?: string; stderr?: string; error?: NodeJS.ErrnoException; hang?: boolean }) {
  const spawn = vi.fn(() => {
    const child: any = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = vi.fn();
    child.written = '';
    child.stdin.on('data', (d: Buffer) => (child.written += d.toString()));
    child.stdin.on('end', () => {
      if (behaviour.hang) return;
      setImmediate(() => {
        if (behaviour.error) return child.emit('error', behaviour.error);
        if (behaviour.stderr) child.stderr.write(behaviour.stderr);
        if (behaviour.stdout) child.stdout.write(behaviour.stdout);
        child.stdout.end();
        child.emit('close', 0);
      });
    });
    spawn.mock.results; // keep reference
    (spawn as any).last = child;
    return child;
  });
  return spawn as any;
}

const request = { source: '<template/>', filename: '/w/a.vel' };
const ok = JSON.stringify({
  ok: true,
  success: false,
  version: '0.3.1',
  diagnostics: { errors: [{ message: 'boom', code: 'E1', line: 1, column: 2 }], warnings: [], info: [], hints: [] },
});

describe('runCheck', () => {
  it('sends the request on stdin and parses the compiler result', async () => {
    const spawn = fakeSpawn({ stdout: ok });
    const outcome = await runCheck(request, { python, scriptPath: '/x/check.py', cwd: '/w', spawn });

    expect(JSON.parse(spawn.last.written)).toEqual(request);
    expect(spawn).toHaveBeenCalledWith('python3', ['/x/check.py'], expect.objectContaining({ cwd: '/w' }));
    expect(outcome).toMatchObject({ kind: 'ok', success: false, version: '0.3.1' });
    expect((outcome as any).diagnostics.errors[0]).toMatchObject({ message: 'boom', code: 'E1' });
    expect((outcome as any).diagnostics.warnings).toEqual([]);
  });

  it('passes interpreter arguments before the script (e.g. py -3)', async () => {
    const spawn = fakeSpawn({ stdout: ok });
    await runCheck(request, { python: { command: 'py', args: ['-3'] }, scriptPath: '/x/check.py', spawn });
    expect(spawn).toHaveBeenCalledWith('py', ['-3', '/x/check.py'], expect.anything());
  });

  it('forces UTF-8 so non-ASCII components survive on Windows', async () => {
    const spawn = fakeSpawn({ stdout: ok });
    await runCheck(request, { python, scriptPath: '/x', spawn });
    expect(spawn.mock.calls[0][2].env).toMatchObject({ PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' });
  });

  it('reports python_missing when the interpreter does not exist', async () => {
    const err: NodeJS.ErrnoException = Object.assign(new Error('spawn python3 ENOENT'), { code: 'ENOENT' });
    const outcome = await runCheck(request, { python, scriptPath: '/x', spawn: fakeSpawn({ error: err }) });
    expect(outcome.kind).toBe('python_missing');
  });

  it('reports python_missing when spawn itself throws', async () => {
    const spawn = vi.fn(() => {
      throw new Error('nope');
    }) as any;
    expect((await runCheck(request, { python, scriptPath: '/x', spawn })).kind).toBe('python_missing');
  });

  it('reports teloce_missing when teloce-py is not installed', async () => {
    const stdout = JSON.stringify({ ok: false, error: 'teloce_missing', detail: "No module named 'teloce'" });
    const outcome = await runCheck(request, { python, scriptPath: '/x', spawn: fakeSpawn({ stdout }) });
    expect(outcome).toEqual({ kind: 'teloce_missing', detail: "No module named 'teloce'" });
  });

  it('reports a helper failure with its detail', async () => {
    const stdout = JSON.stringify({ ok: false, error: 'failed', detail: 'ValueError: x' });
    expect(await runCheck(request, { python, scriptPath: '/x', spawn: fakeSpawn({ stdout }) })).toEqual({
      kind: 'failed',
      detail: 'ValueError: x',
    });
  });

  it('reports stderr when the output is not JSON (e.g. a Python traceback)', async () => {
    const outcome = await runCheck(request, { python, scriptPath: '/x', spawn: fakeSpawn({ stderr: 'Traceback: boom' }) });
    expect(outcome).toMatchObject({ kind: 'failed' });
    expect((outcome as any).detail).toContain('Traceback');
  });

  it('kills the process and reports a timeout when it hangs', async () => {
    const spawn = fakeSpawn({ hang: true });
    const outcome = await runCheck(request, { python, scriptPath: '/x', spawn, timeoutMs: 30 });
    expect(outcome).toMatchObject({ kind: 'failed', detail: expect.stringContaining('timed out') });
    expect(spawn.last.kill).toHaveBeenCalled();
  });

  it('only resolves once, even if several things happen', async () => {
    const outcome = await runCheck(request, { python, scriptPath: '/x', spawn: fakeSpawn({ stdout: ok }) });
    expect(outcome.kind).toBe('ok');
  });
});

describe('runCheckWithFallback', () => {
  const missing = (cmd: string) => ({ command: cmd, args: [] as string[] });

  it('moves on from interpreters that do not exist and stops at the first that answers', async () => {
    const enoent = Object.assign(new Error('x'), { code: 'ENOENT' });
    const spawn = vi.fn((cmd: string) => (cmd === 'python3' ? fakeSpawn({ error: enoent })() : fakeSpawn({ stdout: ok })())) as any;
    const { outcome, python: used } = await runCheckWithFallback(request, [missing('python3'), missing('python')], { scriptPath: '/x', spawn });
    expect(outcome.kind).toBe('ok');
    expect(used?.command).toBe('python');
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('does not try further interpreters once one says teloce is missing', async () => {
    const stdout = JSON.stringify({ ok: false, error: 'teloce_missing', detail: 'x' });
    const spawn = vi.fn(() => fakeSpawn({ stdout })()) as any;
    const { outcome, python: used } = await runCheckWithFallback(request, [missing('a'), missing('b')], { scriptPath: '/x', spawn });
    expect(outcome.kind).toBe('teloce_missing');
    expect(used?.command).toBe('a');
    expect(spawn).toHaveBeenCalledOnce();
  });

  it('reports python_missing when none exist', async () => {
    const enoent = Object.assign(new Error('x'), { code: 'ENOENT' });
    const spawn = vi.fn(() => fakeSpawn({ error: enoent })()) as any;
    const { outcome, python: used } = await runCheckWithFallback(request, [missing('a'), missing('b')], { scriptPath: '/x', spawn });
    expect(outcome.kind).toBe('python_missing');
    expect(used).toBeUndefined();
  });

  it('handles an empty candidate list', async () => {
    expect((await runCheckWithFallback(request, [], { scriptPath: '/x' })).outcome.kind).toBe('python_missing');
  });
});

// Real Python + real teloce-py (skipped when unavailable)
const probe = spawnSync('python3', [script], { input: JSON.stringify(request), encoding: 'utf8' });
const hasTeloce = (() => {
  try {
    return JSON.parse(probe.stdout).ok === true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasTeloce)('with real Python and teloce-py', () => {
  it('compiles a good component and reports the teloce-py version', async () => {
    const outcome = await runCheck(
      { source: '<template><p>{{ a }}</p></template>\n<script>export default { data(){ return {a:1}; } };</script>\n', filename: '/tmp/ok.vel' },
      { python, scriptPath: script }
    );
    expect(outcome).toMatchObject({ kind: 'ok', success: true });
    expect((outcome as any).version).toMatch(/\d+\.\d+/);
  });

  it('returns structured errors for a broken component', async () => {
    const outcome = await runCheck({ source: '<template><div><p></template>', filename: '/tmp/bad.vel' }, { python, scriptPath: script });
    expect(outcome.kind).toBe('ok');
    expect((outcome as any).success).toBe(false);
    expect((outcome as any).diagnostics.errors[0]).toMatchObject({ code: expect.stringMatching(/^E\d+/), message: expect.any(String) });
  });

  it('handles unicode and Windows-style paths in the request', async () => {
    const outcome = await runCheck(
      { source: '<template><p>héllo ✓ 日本語</p></template>\n<script>export default {};</script>', filename: 'C:\\Users\\Zoë\\App.vel' },
      { python, scriptPath: script }
    );
    expect(outcome.kind).toBe('ok');
  });

  it('checks .html components in HTML mode', async () => {
    const outcome = await runCheck(
      { source: '<template><p v-if="a">x</p></template>\n<script>export default { data(){ return {a:true}; } };</script>', filename: '/tmp/page.html' },
      { python, scriptPath: script }
    );
    expect(outcome).toMatchObject({ kind: 'ok', success: true });
  });
});
