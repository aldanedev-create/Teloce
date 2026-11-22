/**
 * Which Python runs teloce-py?
 *
 * The project's own interpreter is what has teloce-py installed, so it is the
 * one we want, in this order:
 *   1. the `teloce.python.path` setting
 *   2. the interpreter selected in the Python extension (venv aware)
 *   3. `python3` / `python` (or `python` / `py -3` on Windows)
 */

export interface PythonCommand {
  command: string;
  /** Arguments that come before the script, e.g. `-3` for the Windows `py` launcher. */
  args: string[];
}

export interface InterpreterSources {
  /** Value of `teloce.python.path` (may be empty). */
  configured?: string;
  /** Interpreter chosen in the Python extension, if installed. */
  fromPythonExtension?: string;
  platform?: NodeJS.Platform;
}

/** Splits a setting like `py -3` or `/venv/bin/python` into command + args. */
export function parseCommand(text: string): PythonCommand {
  const parts = text.match(/"[^"]*"|'[^']*'|\S+/g)?.map((p) => p.replace(/^["']|["']$/g, '')) ?? [];
  // A bare path that happens to contain spaces (Windows) is kept whole.
  if (parts.length > 1 && /[\\/]/.test(text) && !/^\S+\s+-/.test(text.trim())) {
    return { command: text.trim().replace(/^["']|["']$/g, ''), args: [] };
  }
  return { command: parts[0] ?? '', args: parts.slice(1) };
}

/** Interpreters to try, best first. The first that exists wins. */
export function pythonCandidates(sources: InterpreterSources): PythonCommand[] {
  const out: PythonCommand[] = [];
  const add = (c: PythonCommand) => {
    if (c.command && !out.some((o) => o.command === c.command && o.args.join(' ') === c.args.join(' '))) out.push(c);
  };

  if (sources.configured?.trim()) add(parseCommand(sources.configured));
  if (sources.fromPythonExtension?.trim()) add({ command: sources.fromPythonExtension.trim(), args: [] });

  if ((sources.platform ?? process.platform) === 'win32') {
    add({ command: 'python', args: [] });
    add({ command: 'py', args: ['-3'] });
  } else {
    add({ command: 'python3', args: [] });
    add({ command: 'python', args: [] });
  }
  return out;
}

/** Quote a path for a shell command line. */
export function quoteForShell(value: string, shell: string | undefined): string {
  if (!/[\s"'&()]/.test(value)) return value;
  const isPowerShell = /pwsh|powershell/i.test(shell ?? '');
  return isPowerShell ? `& "${value}"` : `"${value.replace(/"/g, '\\"')}"`;
}
