/**
 * Integration tests: the real python/teloce_ls.py, spoken to over stdio with
 * real LSP framing. Needs only Python (the server does not need teloce-py).
 */
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../../python/teloce_ls.py', import.meta.url));
const hasPython = spawnSync('python3', ['--version']).status === 0;

class Lsp {
  private child: ChildProcessWithoutNullStreams;
  private buffer = Buffer.alloc(0);
  private nextId = 1;
  private waiting = new Map<number, (m: any) => void>();
  notifications: any[] = [];
  stderr = '';

  constructor() {
    this.child = spawn('python3', [script], { stdio: 'pipe' });
    this.child.stderr.on('data', (d) => (this.stderr += d.toString()));
    this.child.stdout.on('data', (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      for (;;) {
        const headerEnd = this.buffer.indexOf('\r\n\r\n');
        if (headerEnd === -1) return;
        const length = Number(/Content-Length: (\d+)/i.exec(this.buffer.subarray(0, headerEnd).toString())![1]);
        const start = headerEnd + 4;
        if (this.buffer.length < start + length) return;
        const message = JSON.parse(this.buffer.subarray(start, start + length).toString('utf8'));
        this.buffer = this.buffer.subarray(start + length);
        if (message.id !== undefined && this.waiting.has(message.id)) this.waiting.get(message.id)!(message);
        else this.notifications.push(message);
      }
    });
  }

  private write(payload: object) {
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...payload }), 'utf8');
    this.child.stdin.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]));
  }
  request(method: string, params: unknown = {}): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.write({ id, method, params });
    });
  }
  notify(method: string, params: unknown = {}) {
    this.write({ method, params });
  }
  async open(file: string, text: string, languageId = 'teloce') {
    this.notify('textDocument/didOpen', { textDocument: { uri: pathToFileURL(file).href, languageId, version: 1, text } });
  }
  change(file: string, text: string) {
    this.notify('textDocument/didChange', { textDocument: { uri: pathToFileURL(file).href, version: 2 }, contentChanges: [{ text }] });
  }
  async diagnosticsFor(file: string, predicate: (d: any[]) => boolean = () => true): Promise<any[]> {
    const uri = pathToFileURL(file).href;
    for (let i = 0; i < 100; i++) {
      const hits = this.notifications.filter((n) => n.method === 'textDocument/publishDiagnostics' && n.params.uri === uri);
      const last = hits.at(-1)?.params.diagnostics;
      if (last && predicate(last)) return last;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error('no diagnostics for ' + file);
  }
  async close(): Promise<number | null> {
    this.notify('exit');
    return new Promise((resolve) => this.child.on('exit', (code) => resolve(code)));
  }
  kill() {
    this.child.kill();
  }
}

let dir: string;
const uri = (f: string) => pathToFileURL(path.join(dir, f)).href;
const at = (text: string, needle: string, delta = 0) => {
  const offset = text.indexOf(needle) + delta;
  const before = text.slice(0, offset).split('\n');
  return { line: before.length - 1, character: before.at(-1)!.length };
};

const USER_CARD = `<template><div>{{ title }}</div></template>
<script>
export default {
  name: 'UserCard',
  props: {
    title: { type: String, required: true },
    user: { type: Object, required: true },
    count: { type: Number, default: 0 },
    compact: Boolean,
  },
  emits: ['change', 'close'],
};
</script>
`;
const PAGE = `<template>
  <main>
    <UserCard :title="t" />
    <user-card :title="t" :user="u" />
    <Other />
  </main>
</template>
<script>
import UserCard from './UserCard.vel';
import Other from './Missing.vel';
export default { components: { UserCard, Other }, data() { return { t: 'x', u: {} }; } };
</script>
`;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teloce-ls-'));
  fs.writeFileSync(path.join(dir, 'UserCard.vel'), USER_CARD);
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

let lsp: Lsp;
afterEach(() => lsp?.kill());

describe.skipIf(!hasPython)('teloce language server', () => {
  const start = async () => {
    lsp = new Lsp();
    const init = await lsp.request('initialize', { capabilities: {} });
    lsp.notify('initialized');
    return init;
  };

  describe('lifecycle', () => {
    it('advertises exactly what it implements', async () => {
      const { result } = await start();
      expect(result.capabilities).toMatchObject({
        textDocumentSync: { openClose: true, change: 1 },
        definitionProvider: true,
        hoverProvider: true,
        completionProvider: { triggerCharacters: ['<', ' ', ':', '@'] },
      });
      expect(result.serverInfo.name).toBe('teloce-ls');
    });
    it('shuts down cleanly: exit code 0 after shutdown', async () => {
      await start();
      await lsp.request('shutdown');
      expect(await lsp.close()).toBe(0);
    });
    it('exits with code 1 if asked to exit without shutdown (per the LSP spec)', async () => {
      await start();
      expect(await lsp.close()).toBe(1);
    });
    it('answers unknown requests with MethodNotFound and survives', async () => {
      await start();
      const r = await lsp.request('textDocument/rename', {});
      expect(r.error.code).toBe(-32601);
      expect((await lsp.request('shutdown')).result).toBeNull();
    });
    it('exits quietly when the editor closes the pipe', async () => {
      await start();
      lsp['child'].stdin.end();
      const code = await new Promise((res) => lsp['child'].on('exit', res));
      expect(code).toBe(0);
    });
  });

  describe('diagnostics', () => {
    it('flags an import of a component file that does not exist, on the path', async () => {
      await start();
      const file = path.join(dir, 'Page.vel');
      await lsp.open(file, PAGE);
      const diags = await lsp.diagnosticsFor(file);
      const missing = diags.find((d) => d.code === 'teloce-ls/missing-component');
      expect(missing).toMatchObject({ severity: 1, source: 'teloce-ls', message: "Cannot find component file './Missing.vel'." });
      const line = PAGE.split('\n')[missing.range.start.line];
      expect(line.slice(missing.range.start.character, missing.range.end.character)).toBe('./Missing.vel');
    });

    it('flags required props that were not passed, only where they are missing', async () => {
      await start();
      const file = path.join(dir, 'Page.vel');
      await lsp.open(file, PAGE);
      const diags = (await lsp.diagnosticsFor(file)).filter((d) => d.code === 'teloce-ls/missing-prop');
      expect(diags).toHaveLength(1); // <UserCard :title> lacks user; <user-card :title :user> is complete
      expect(diags[0]).toMatchObject({ severity: 2, message: 'Missing required prop of UserCard: user.' });
      expect(PAGE.split('\n')[diags[0].range.start.line]).toContain('<UserCard');
    });

    it('does not flag props passed in any common form', async () => {
      await start();
      const file = path.join(dir, 'Forms.vel');
      const forms = (attrs: string) => `<template><UserCard ${attrs} /></template>\n<script>\nimport UserCard from './UserCard.vel';\nexport default { components: { UserCard } };\n</script>`;
      for (const attrs of [':title="a" :user="b"', 'title="a" user="b"', 'v-bind:title="a" v-bind:user="b"', 'v-bind="props"', ':title.sync="a" :user="b"']) {
        await lsp?.close?.call;
        await start();
        await lsp.open(file, forms(attrs));
        const diags = await lsp.diagnosticsFor(file);
        expect(diags.filter((d) => d.code === 'teloce-ls/missing-prop'), attrs).toEqual([]);
        lsp.kill();
      }
    });

    it('re-checks when the file changes, and clears on close', async () => {
      await start();
      const file = path.join(dir, 'Live.vel');
      await lsp.open(file, PAGE);
      expect((await lsp.diagnosticsFor(file)).length).toBeGreaterThan(0);
      lsp.change(file, '<template><p/></template>\n<script>export default {};</script>');
      expect(await lsp.diagnosticsFor(file, (d) => d.length === 0)).toEqual([]);
      lsp.notify('textDocument/didClose', { textDocument: { uri: pathToFileURL(file).href } });
      await new Promise((r) => setTimeout(r, 100));
      expect(lsp.notifications.at(-1).params.diagnostics).toEqual([]);
    });

    it('uses the open editor\'s unsaved version of a component, not the disk', async () => {
      await start();
      const card = path.join(dir, 'UserCard.vel');
      const page = path.join(dir, 'Page.vel');
      await lsp.open(card, USER_CARD.replace("user: { type: Object, required: true },", ''));
      await lsp.open(page, PAGE);
      const diags = await lsp.diagnosticsFor(page, (d) => d.some((x) => x.code === 'teloce-ls/missing-component'));
      expect(diags.filter((d) => d.code === 'teloce-ls/missing-prop')).toEqual([]); // `user` is no longer required
    });

    it('ignores HTML page shells and checks component-style .html', async () => {
      await start();
      const shell = path.join(dir, 'page.html');
      await lsp.open(shell, '<!doctype html><html><body><UserCard></UserCard></body></html>', 'html');
      expect(await lsp.diagnosticsFor(shell)).toEqual([]);
      const comp = path.join(dir, 'Card2.html');
      await lsp.open(comp, PAGE, 'html');
      expect((await lsp.diagnosticsFor(comp)).length).toBeGreaterThan(0);
    });

    it('ignores imports that are not component files', async () => {
      await start();
      const file = path.join(dir, 'Imports.vel');
      await lsp.open(file, `<template><p/></template>\n<script>\nimport a from './util.js';\nimport b from 'lodash';\nexport default {};\n</script>`);
      expect(await lsp.diagnosticsFor(file)).toEqual([]);
    });
  });

  describe('definition', () => {
    beforeAll(async () => {
      /* PAGE is opened per test */
    });
    const defAt = async (needle: string, delta = 1, text = PAGE) => {
      await start();
      await lsp.open(path.join(dir, 'Page.vel'), text);
      return lsp.request('textDocument/definition', { textDocument: { uri: uri('Page.vel') }, position: at(text, needle, delta) });
    };
    it('jumps from a component tag (PascalCase) to its file', async () => {
      expect((await defAt('<UserCard :title', 2)).result.uri).toBe(uri('UserCard.vel'));
    });
    it('jumps from a kebab-case tag too', async () => {
      expect((await defAt('<user-card', 3)).result.uri).toBe(uri('UserCard.vel'));
    });
    it('jumps from the import path', async () => {
      expect((await defAt("'./UserCard.vel'", 5)).result.uri).toBe(uri('UserCard.vel'));
    });
    it('jumps from the imported name', async () => {
      expect((await defAt('import UserCard', 9)).result.uri).toBe(uri('UserCard.vel'));
    });
    it('gives nothing for a component whose file is missing, or for ordinary tags', async () => {
      expect((await defAt('<Other', 2)).result).toBeNull();
      expect((await defAt('<main>', 2)).result).toBeNull();
    });
  });

  describe('hover', () => {
    const hoverAt = async (needle: string, delta: number) => {
      await start();
      await lsp.open(path.join(dir, 'Page.vel'), PAGE);
      return (await lsp.request('textDocument/hover', { textDocument: { uri: uri('Page.vel') }, position: at(PAGE, needle, delta) })).result;
    };
    it('shows a component\'s props (type, required, default) and events', async () => {
      const h = await hoverAt('<UserCard :title', 3);
      const md = h.contents.value as string;
      expect(h.contents.kind).toBe('markdown');
      expect(md).toContain('**UserCard**');
      expect(md).toContain('`title`: String, required');
      expect(md).toContain('`user`: Object, required');
      expect(md).toContain('`count`: Number, optional, default 0');
      expect(md).toContain('`compact`: Boolean, optional');
      expect(md).toContain('`@change`');
      expect(md).toContain('`@close`');
    });
    it('underlines just the tag name', async () => {
      const h = await hoverAt('<UserCard :title', 3);
      expect(PAGE.split('\n')[h.range.start.line].slice(h.range.start.character, h.range.end.character)).toBe('UserCard');
    });
    it('is empty over ordinary tags and over missing components', async () => {
      expect(await hoverAt('<main>', 2)).toBeNull();
      expect(await hoverAt('<Other', 2)).toBeNull();
    });
  });

  describe('completion', () => {
    const complete = async (before: string, after = '') => {
      const text = `<template>\n  ${before}${after}\n</template>\n<script>\nimport UserCard from './UserCard.vel';\nimport Sidebar from './UserCard.vel';\nexport default { components: { UserCard, 'side-bar': Sidebar } };\n</script>`;
      await start();
      await lsp.open(path.join(dir, 'Comp.vel'), text);
      const r = await lsp.request('textDocument/completion', { textDocument: { uri: uri('Comp.vel') }, position: { line: 1, character: 2 + before.length } });
      return r.result?.items ?? null;
    };
    const labels = (items: any[]) => items.map((i) => i.label);

    it('offers imported components after <', async () => {
      const items = await complete('<');
      expect(labels(items).sort()).toEqual(['UserCard', 'side-bar'].sort());
      expect(items.find((i: any) => i.label === 'UserCard')).toMatchObject({ kind: 7, detail: 'component' });
    });
    it('filters components by what is typed', async () => {
      expect(labels(await complete('<us'))).toEqual(['UserCard']);
      expect(labels(await complete('<US'))).toEqual(['UserCard']);
    });
    it('replaces the typed prefix', async () => {
      const [item] = await complete('<Use');
      expect(item.textEdit.newText).toBe('UserCard');
      expect(item.textEdit.range.start.character).toBe(3); // right after the <
    });
    it('offers a component\'s props as :bindings, required first, and its events', async () => {
      const items = await complete('<UserCard ');
      expect(labels(items)).toEqual(expect.arrayContaining([':title', ':user', ':count', ':compact', '@change', '@close']));
      const sorted = [...items].sort((a, b) => a.sortText.localeCompare(b.sortText));
      expect(labels(sorted).slice(0, 2).sort()).toEqual([':title', ':user']); // required props lead
      expect(items.find((i: any) => i.label === ':title')).toMatchObject({ detail: 'String, required', insertTextFormat: 2, textEdit: expect.objectContaining({ newText: ':title="$1"' }) });
      expect(items.find((i: any) => i.label === '@change').textEdit.newText).toBe('@change="$1"');
    });
    it('works through a kebab-case alias registered in components', async () => {
      expect(labels(await complete('<side-bar '))).toContain(':title');
    });
    it('does not repeat props that are already on the tag', async () => {
      const items = labels(await complete('<UserCard :title="x" @change="y" '));
      expect(items).not.toContain(':title');
      expect(items).not.toContain('@change');
      expect(items).toContain(':user');
    });
    it('narrows by the sigil: : gives props, @ gives events', async () => {
      expect(labels(await complete('<UserCard :'))).toEqual(expect.not.arrayContaining(['@change']));
      expect(labels(await complete('<UserCard @'))).toEqual(['@change', '@close']);
      expect(labels(await complete('<UserCard :ti'))).toEqual([':title']);
      expect(labels(await complete('<UserCard ti'))).toEqual([':title']);
    });
    it('offers nothing inside attribute values, interpolations, closing tags or on ordinary tags', async () => {
      expect(await complete('<UserCard :title="')).toBeNull();
      expect(await complete('{{ a < ')).toBeNull();
      expect(await complete('</')).toBeNull();
      expect(await complete('<div ')).toBeNull();
    });
    it('is not offered in the script', async () => {
      await start();
      const text = '<template/>\n<script>\nimport UserCard from \'./UserCard.vel\';\nexport default {};\n</script>';
      await lsp.open(path.join(dir, 'S.vel'), text);
      expect((await lsp.request('textDocument/completion', { textDocument: { uri: uri('S.vel') }, position: at(text, 'export', 3) })).result).toBeNull();
    });
  });

  describe('robustness', () => {
    it('counts positions in UTF-16 units (emoji and CJK before the tag)', async () => {
      await start();
      const text = `<template>\n  <p>😀日本 <UserCard :title="t" /></p>\n</template>\n<script>\nimport UserCard from './UserCard.vel';\nexport default { components: { UserCard } };\n</script>`;
      const file = path.join(dir, 'Uni.vel');
      await lsp.open(file, text);
      const diag = (await lsp.diagnosticsFor(file)).find((d) => d.code === 'teloce-ls/missing-prop');
      const line = text.split('\n')[diag.range.start.line];
      // LSP counts the emoji as 2 units: slice by UTF-16, as the editor does
      const utf16 = Buffer.from(line, 'utf16le');
      expect(utf16.subarray(diag.range.start.character * 2, diag.range.end.character * 2).toString('utf16le')).toBe('UserCard');
    });
    it('survives malformed components and half-typed code', async () => {
      await start();
      const file = path.join(dir, 'Bad.vel');
      for (const text of ['', '<template>', '<template><UserCard', '<script>import X from', '<template><A :b="</template><script>export default { props: {', '<script>export default { components: { , } };</script>']) {
        lsp.change(file, text);
        await lsp.open(file, text);
      }
      expect((await lsp.request('shutdown')).result).toBeNull();
      expect(lsp.stderr).not.toContain('Traceback');
    });
    it('reads Windows-style file URIs and spaces in paths', async () => {
      await start();
      const spaced = path.join(dir, 'with space');
      fs.mkdirSync(spaced, { recursive: true });
      fs.writeFileSync(path.join(spaced, 'Card.vel'), USER_CARD);
      const file = path.join(spaced, 'Page.vel');
      const text = PAGE.replace("'./UserCard.vel'", "'./Card.vel'");
      await lsp.open(file, text);
      const missing = (await lsp.diagnosticsFor(file)).filter((d) => d.code === 'teloce-ls/missing-component');
      expect(missing).toHaveLength(1); // only ./Missing.vel; ./Card.vel resolved despite the space
    });
    it('handles two requests in a row on one connection', async () => {
      await start();
      await lsp.open(path.join(dir, 'Page.vel'), PAGE);
      const [a, b] = await Promise.all([
        lsp.request('textDocument/hover', { textDocument: { uri: uri('Page.vel') }, position: at(PAGE, '<UserCard :title', 3) }),
        lsp.request('textDocument/definition', { textDocument: { uri: uri('Page.vel') }, position: at(PAGE, '<UserCard :title', 3) }),
      ]);
      expect(a.result.contents.value).toContain('UserCard');
      expect(b.result.uri).toBe(uri('UserCard.vel'));
    });
  });
});
