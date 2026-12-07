// Release smoke test: runs the *built* extension the way an installed copy
// runs, against the REAL teloce-py compiler (needs Python + `pip install teloce-py`).
//
//   pnpm build && pnpm test:bundle
//
// dist/ and python/ are copied into an empty temp folder (no node_modules), the
// extension is activated against a fake `vscode`, and the diagnostics it
// publishes for three open files are checked.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const here = path.join(__dirname, '..');
if (!fs.existsSync(path.join(here, 'dist', 'extension.cjs'))) {
  console.error('dist/extension.cjs not found. Run `pnpm build` first.');
  process.exit(2);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teloce-smoke-'));
fs.cpSync(path.join(here, 'dist'), path.join(tmp, 'dist'), { recursive: true });
fs.cpSync(path.join(here, 'python'), path.join(tmp, 'python'), { recursive: true });

const failures = [];
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures.push(msg); };

const noop = () => ({ dispose() {} });
const ev = () => () => noop();
class Position { constructor(l, c) { this.line = l; this.character = c; } }
class Range { constructor(a, b) { this.start = a; this.end = b; } }
class Diagnostic { constructor(range, message, severity) { Object.assign(this, { range, message, severity }); } }
const stub = () => new Proxy(function () {}, { get: (_, k) => (k === 'then' ? undefined : stub()), apply: () => noop(), construct: () => ({}) });

function makeDoc(name, languageId, text) {
  const fsPath = path.join(tmp, name);
  const doc = {
    uri: { scheme: 'file', fsPath, toString: () => `file://${fsPath}` },
    languageId, version: 1, getText: () => text,
    positionAt(o) { const b = text.slice(0, o); return new Position(b.split('\n').length - 1, o - (b.lastIndexOf('\n') + 1)); },
    textAt(range) { const lines = text.split('\n'); const { start, end } = range; return start.line === end.line ? lines[start.line].slice(start.character, end.character) : ''; },
  };
  return doc;
}

const unclosed = makeDoc('Unclosed.vel', 'teloce', '<template>\n  <div>\n    <p>{{ msg }}\n</template>\n<script>\nexport default {};\n</script>\n');
const htmlComponent = makeDoc('Card.html', 'html', '<template>\n  <section>\n    <li v-for="t in ts">x</li>\n</template>\n<script>\nexport default {};\n</script>\n');
const shell = makeDoc('page.html', 'html', '<!doctype html><html><body>{% block x %}<p>{{ y }}</body></html>');

const collections = [];
const sent = [];
let terminalLines = [];
const settings = new Proxy({}, { get: () => undefined });

const vscode = new Proxy({
  Position, Range, Diagnostic,
  EventEmitter: class { constructor() { this.event = () => noop(); } fire() {} dispose() {} },
  SnippetString: class { constructor(v) { this.value = v; } },
  Uri: { file: (p) => ({ scheme: 'file', fsPath: p }), from: (p) => p },
  DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
  CompletionItemKind: {}, StatusBarAlignment: { Left: 1, Right: 2 },
  languages: new Proxy({
    createDiagnosticCollection: (name) => {
      const c = { name, entries: new Map(), set(u, d) { this.entries.set(u.toString(), d); }, get(u) { return this.entries.get(u.toString()); }, delete(u) { this.entries.delete(u.toString()); }, has(u) { return this.entries.has(u.toString()); }, dispose() {} };
      collections.push(c); return c;
    },
  }, { get: (t, k) => (k in t ? t[k] : () => noop()) }),
  workspace: {
    textDocuments: [unclosed, htmlComponent, shell],
    // the language-server client needs the real vscode, so it is switched off here and
    // the packaged server is checked by a direct handshake below
    getConfiguration: (section) => ({ get: (k, d) => (section === 'teloce.server' && k === 'enable' ? false : d), update() {}, inspect() {} }),
    getWorkspaceFolder: () => ({ uri: { fsPath: tmp } }), workspaceFolders: [{ uri: { fsPath: tmp } }],
    registerTextDocumentContentProvider: () => noop(),
    onDidOpenTextDocument: ev(), onDidChangeTextDocument: ev(), onDidCloseTextDocument: ev(), onDidSaveTextDocument: ev(), onDidChangeConfiguration: ev(),
  },
  window: {
    activeTextEditor: undefined, terminals: [], onDidChangeActiveTextEditor: ev(),
    showInformationMessage: () => Promise.resolve(undefined), showWarningMessage: (m) => { sent.push(m); return Promise.resolve(undefined); },
    createStatusBarItem: () => ({ show() {}, hide() {}, dispose() {} }),
    createTerminal: () => ({ show() {}, sendText: (l) => terminalLines.push(l) }),
  },
  extensions: { getExtension: () => undefined },
  commands: { registerCommand: (id, fn) => { vscode.__cmds.set(id, fn); return noop(); }, executeCommand: () => Promise.resolve() },
  env: { shell: '/bin/bash' },
  __cmds: new Map(),
}, { get: (t, k) => (k in t ? t[k] : stub()) });

const load = Module._load;
Module._load = function (request, ...rest) { return request === 'vscode' ? vscode : load.call(this, request, ...rest); };

let ext;
try { ext = require(path.join(tmp, 'dist', 'extension.cjs')); }
catch (e) { console.error('FAIL loading bundle:', e.message); process.exit(1); }

const context = { subscriptions: [], extensionPath: tmp };
check(typeof ext.activate === 'function', 'bundle exports activate');
try { ext.activate(context); check(true, 'activate() ran without throwing'); } catch (e) { check(false, `activate() threw: ${e.message}`); }

setTimeout(async () => {
  const col = collections.find((c) => c.name === 'teloce');
  check(!!col, 'teloce diagnostics collection created');
  const mark = (d, diag) => d.textAt(diag.range);

  const a = (col && col.get(unclosed.uri)) || [];
  check(a.some((x) => /Missing closing tag <\/p>/.test(x.message) && x.code === 'E1001'), 'Unclosed.vel: teloce-py reports the missing </p>');
  check(a.some((x) => mark(unclosed, x) === '<p'), 'Unclosed.vel: the error is underlined on the <p tag');
  check(a.some((x) => mark(unclosed, x) === '<div'), 'Unclosed.vel: the missing </div> is underlined on <div');

  const b = (col && col.get(htmlComponent.uri)) || [];
  check(b.length > 0, 'Card.html: component-style .html is checked too');
  check(b.some((x) => x.code === 'teloce-lint/for-key' && mark(htmlComponent, x) === 'v-for'), 'Card.html: lint finds the v-for without a key');

  check(!(col && col.has(shell.uri)), 'page.html: an HTML page shell is left alone');

  await vscode.__cmds.get('teloce.openDebugger')();
  await vscode.__cmds.get('teloce.build')();
  check(terminalLines.some((l) => /-m teloce debug --host localhost --port 9000$/.test(l)), 'Open Debug Dashboard runs `teloce debug`');
  check(terminalLines.some((l) => /-m teloce build$/.test(l)), 'Build runs `teloce build`');
  check(!sent.some((m) => /not installed|couldn't find Python/.test(m)), 'no "teloce-py missing" warning (real teloce-py was found)');

  // The packaged language server: start it from the copied folder and do the LSP handshake.
  const server = require('node:child_process').spawn('python3', [path.join(tmp, 'python', 'teloce_ls.py')]);
  const reply = await new Promise((resolve) => {
    let out = '';
    server.stdout.on('data', (d) => { out += d; if (/\r\n\r\n/.test(out) && out.includes('teloce-ls')) resolve(out); });
    setTimeout(() => resolve(out), 4000);
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { capabilities: {} } });
    server.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  });
  check(/"name": "teloce-ls"/.test(reply) && /definitionProvider/.test(reply), 'language server: the packaged server answers the LSP handshake');
  server.kill();

  context.subscriptions.forEach((s) => { try { s.dispose(); } catch { /* ignore */ } });
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(failures.length ? `\nSMOKE FAILED (${failures.length})` : '\nSMOKE OK');
  process.exit(failures.length ? 1 : 0);
}, 3000);
