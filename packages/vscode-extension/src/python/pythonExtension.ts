/**
 * Reads the interpreter selected in the Python extension (venv aware), so
 * diagnostics run with the same Python that has teloce-py installed.
 */

import * as vscode from 'vscode';

export async function pythonExtensionPath(resource?: vscode.Uri): Promise<string | undefined> {
  const ext = vscode.extensions.getExtension<any>('ms-python.python');
  if (!ext) return undefined;

  const api = ext.isActive ? ext.exports : await ext.activate();
  // Current API
  const env = api?.environments?.getActiveEnvironmentPath?.(resource);
  if (env?.path) return env.path as string;
  // Older API
  const legacy = api?.settings?.getExecutionDetails?.(resource)?.execCommand;
  return Array.isArray(legacy) && legacy.length ? (legacy[0] as string) : undefined;
}
