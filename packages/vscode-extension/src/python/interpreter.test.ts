import { describe, expect, it } from 'vitest';
import { parseCommand, pythonCandidates, quoteForShell } from './interpreter.js';

describe('parseCommand', () => {
  it.each([
    ['python3', 'python3', []],
    ['py -3', 'py', ['-3']],
    ['/venv/bin/python', '/venv/bin/python', []],
    ['"C:\\Program Files\\Python312\\python.exe"', 'C:\\Program Files\\Python312\\python.exe', []],
    ['C:\\Program Files\\Python312\\python.exe', 'C:\\Program Files\\Python312\\python.exe', []],
    ['uv run python', 'uv', ['run', 'python']],
    ['', '', []],
  ])('%j', (text, command, args) => {
    expect(parseCommand(text)).toEqual({ command, args });
  });
});

describe('pythonCandidates', () => {
  it('prefers the setting, then the Python extension, then the defaults', () => {
    const out = pythonCandidates({ configured: '/a/python', fromPythonExtension: '/b/python', platform: 'linux' });
    expect(out.map((c) => c.command)).toEqual(['/a/python', '/b/python', 'python3', 'python']);
  });

  it('uses python then the py launcher on Windows', () => {
    const out = pythonCandidates({ platform: 'win32' });
    expect(out).toEqual([
      { command: 'python', args: [] },
      { command: 'py', args: ['-3'] },
    ]);
  });

  it('uses python3 then python elsewhere', () => {
    expect(pythonCandidates({ platform: 'darwin' }).map((c) => c.command)).toEqual(['python3', 'python']);
  });

  it('ignores blank settings and removes duplicates', () => {
    const out = pythonCandidates({ configured: '  ', fromPythonExtension: 'python3', platform: 'linux' });
    expect(out.map((c) => c.command)).toEqual(['python3', 'python']);
  });
});

describe('quoteForShell', () => {
  it('leaves simple paths alone', () => {
    expect(quoteForShell('python3', 'bash')).toBe('python3');
  });
  it('quotes paths with spaces for bash/cmd', () => {
    expect(quoteForShell('C:\\My Python\\python.exe', 'cmd.exe')).toBe('"C:\\My Python\\python.exe"');
  });
  it('uses the call operator for PowerShell', () => {
    expect(quoteForShell('C:\\My Python\\python.exe', 'C:\\...\\pwsh.exe')).toBe('& "C:\\My Python\\python.exe"');
    expect(quoteForShell('C:\\My Python\\python.exe', 'powershell')).toBe('& "C:\\My Python\\python.exe"');
  });
});
