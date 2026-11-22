/**
 * Runs `python/check.py` (teloce-py's compiler) on the current editor text.
 */

import { spawn as nodeSpawn, type SpawnOptions } from 'node:child_process';
import type { PythonCommand } from './interpreter.js';

export interface RawDiagnostic {
  message: string;
  filename?: string | null;
  line?: number | null;
  column?: number | null;
  code?: string | null;
  suggestions?: string[];
  notes?: string[];
}

export interface RawDiagnostics {
  errors: RawDiagnostic[];
  warnings: RawDiagnostic[];
  info: RawDiagnostic[];
  hints: RawDiagnostic[];
}

export type CheckOutcome =
  | { kind: 'ok'; success: boolean; version?: string; diagnostics: RawDiagnostics }
  | { kind: 'python_missing'; detail: string }
  | { kind: 'teloce_missing'; detail: string }
  | { kind: 'failed'; detail: string };

export interface RunOptions {
  python: PythonCommand;
  scriptPath: string;
  cwd?: string;
  timeoutMs?: number;
  /** Injectable for tests. */
  spawn?: (command: string, args: string[], options: SpawnOptions) => ReturnType<typeof nodeSpawn>;
}

const EMPTY: RawDiagnostics = { errors: [], warnings: [], info: [], hints: [] };

export function runCheck(request: { source: string; filename: string }, options: RunOptions): Promise<CheckOutcome> {
  const { python, scriptPath, cwd, timeoutMs = 10_000 } = options;
  const spawn = options.spawn ?? nodeSpawn;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (outcome: CheckOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(outcome);
    };

    let child: ReturnType<typeof nodeSpawn>;
    try {
      child = spawn(python.command, [...python.args, scriptPath], {
        cwd,
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      });
    } catch (error) {
      resolve({ kind: 'python_missing', detail: String(error) });
      return;
    }

    const timer = setTimeout(() => {
      child.kill();
      finish({ kind: 'failed', detail: `timed out after ${timeoutMs} ms` });
    }, timeoutMs);

    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => (stdout += chunk));
    child.stderr?.on('data', (chunk: string) => (stderr += chunk));

    child.on('error', (error: NodeJS.ErrnoException) => {
      finish(
        error.code === 'ENOENT'
          ? { kind: 'python_missing', detail: `${python.command} was not found` }
          : { kind: 'failed', detail: error.message }
      );
    });

    child.on('close', () => {
      let reply: any;
      try {
        reply = JSON.parse(stdout);
      } catch {
        finish({ kind: 'failed', detail: (stderr || stdout || 'no output from python').trim().slice(0, 500) });
        return;
      }
      if (reply?.ok) {
        finish({
          kind: 'ok',
          success: Boolean(reply.success),
          version: reply.version ?? undefined,
          diagnostics: { ...EMPTY, ...reply.diagnostics },
        });
      } else if (reply?.error === 'teloce_missing') {
        finish({ kind: 'teloce_missing', detail: String(reply.detail ?? '') });
      } else {
        finish({ kind: 'failed', detail: String(reply?.detail ?? 'unknown failure') });
      }
    });

    child.stdin?.on('error', () => {
      /* the process may exit before reading; 'close' reports what happened */
    });
    child.stdin?.end(JSON.stringify(request));
  });
}

/** Tries each interpreter until one exists; stops at the first real answer. */
export async function runCheckWithFallback(
  request: { source: string; filename: string },
  candidates: PythonCommand[],
  options: Omit<RunOptions, 'python'>
): Promise<{ outcome: CheckOutcome; python?: PythonCommand }> {
  let last: CheckOutcome = { kind: 'python_missing', detail: 'no Python interpreter found' };
  for (const python of candidates) {
    const outcome = await runCheck(request, { ...options, python });
    if (outcome.kind !== 'python_missing') return { outcome, python };
    last = outcome;
  }
  return { outcome: last };
}
