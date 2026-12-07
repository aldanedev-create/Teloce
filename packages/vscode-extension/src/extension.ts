/**
 * Teloce for VS Code: editor support for teloce-py components (`.vel`, and
 * component-style `.html`). The heavy lifting is teloce-py itself:
 * diagnostics come from its compiler and the CLI commands launch its tools.
 */

import * as path from 'node:path';
import * as vscode from 'vscode';
import { registerAutoClose } from './autoClose.js';
import { registerCommands } from './commands.js';
import { TeloceDiagnostics } from './diagnostics/provider.js';
import { TeloceEmbedded } from './embedded/provider.js';
import { TeloceLanguageMode } from './languageMode.js';
import { TeloceLanguageProvider } from './language/provider.js';
import { pythonExtensionPath } from './python/pythonExtension.js';
import { TeloceSymbolProvider } from './providers/symbols.js';
import { registerStatusBar } from './statusBar.js';

const SELECTOR: vscode.DocumentSelector = [{ language: 'teloce' }, { language: 'html', scheme: 'file' }];

export function activate(context: vscode.ExtensionContext) {
  const language = new TeloceLanguageProvider();
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(SELECTOR, language, '<', ' ', ':', '@', '.', '|', '{', '"', "'"),
    vscode.languages.registerHoverProvider(SELECTOR, language),
    vscode.languages.registerDocumentSymbolProvider(SELECTOR, new TeloceSymbolProvider())
  );

  // .vel files: forward HTML and CSS completion/hover to VS Code's own services,
  // and close tags as you type (VS Code does both itself for .html files).
  const embedded = new TeloceEmbedded();
  embedded.register([{ language: 'teloce' }]);
  context.subscriptions.push(embedded, registerAutoClose());

  const diagnostics = new TeloceDiagnostics({
    scriptPath: path.join(context.extensionPath, 'python', 'check.py'),
    pythonExtensionPath,
  });
  diagnostics.register();
  context.subscriptions.push(diagnostics);

  // The Teloce language server (python/teloce_ls.py): go to definition, component hover,
  // props/events completion and cross-file checks.
  const server = new TeloceServer({ extensionPath: context.extensionPath, pythonExtensionPath, log: logger.log });
  server.register();
  context.subscriptions.push(server);

  registerCommands(context, diagnostics, pythonExtensionPath);
  registerStatusBar(context, diagnostics);

  const languageMode = new TeloceLanguageMode();
  languageMode.register();
  context.subscriptions.push(languageMode);
}

export function deactivate() {}
