import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { FakeDocument } from '../../__mocks__/fakeDocument';
import { TeloceEmbedded, FORWARD_TRIGGERS } from './provider.js';
import { VIRTUAL_SCHEME } from './virtual.js';

const VEL = '<template>\n  <di\n</template>\n<script>\nexport default {};\n</script>\n<style>\n.a { col }\n</style>\n';
const asDoc = (d: FakeDocument) => d as unknown as vscode.TextDocument;
const exec = vi.mocked(vscode.commands.executeCommand);
const token = {} as vscode.CancellationToken;
const ctx = (triggerCharacter?: string) => ({ triggerCharacter }) as vscode.CompletionContext;

let provider: TeloceEmbedded;
beforeEach(() => {
  exec.mockReset();
  vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (_k: string, d?: unknown) => d, update: vi.fn(), inspect: vi.fn() } as never);
  provider = new TeloceEmbedded();
});

describe('completion forwarding', () => {
  it('asks the HTML service, through a virtual .html document, from inside the template', async () => {
    const doc = new FakeDocument(VEL, 'teloce', '/w/App.vel');
    exec.mockResolvedValue({ items: [{ label: 'div' }, { label: 'details' }] } as never);
    const items = await provider.provideCompletionItems(asDoc(doc), doc.positionOf('<di', 3), token, ctx('<'));

    expect(items.map((i) => i.label)).toEqual(['div', 'details']);
    const [command, uri, position, trigger] = exec.mock.calls[0] as [string, { scheme: string; path: string; query: string }, vscode.Position, string];
    expect(command).toBe('vscode.executeCompletionItemProvider');
    expect(uri.scheme).toBe(VIRTUAL_SCHEME);
    expect(uri.path).toBe('/App.vel.html');
    expect(decodeURIComponent(uri.query)).toBe(doc.uri.toString());
    expect(position).toEqual(doc.positionOf('<di', 3)); // same position: the virtual text keeps every offset
    expect(trigger).toBe('<');
  });

  it('asks the CSS service from inside a style block', async () => {
    const doc = new FakeDocument(VEL, 'teloce', '/w/App.vel');
    exec.mockResolvedValue({ items: [{ label: 'color' }] } as never);
    await provider.provideCompletionItems(asDoc(doc), doc.positionOf('col }', 3), token, ctx());
    expect((exec.mock.calls[0][1] as { path: string }).path).toBe('/App.vel.css');
  });

  it('does nothing in the script (that is JavaScript, not HTML or CSS)', async () => {
    const doc = new FakeDocument(VEL, 'teloce', '/w/App.vel');
    expect(await provider.provideCompletionItems(asDoc(doc), doc.positionOf('export'), token, ctx())).toEqual([]);
    expect(exec).not.toHaveBeenCalled();
  });

  it('does nothing for .html files (VS Code already handles them in HTML mode)', async () => {
    const doc = new FakeDocument('<template><di</template>', 'html', '/w/Card.html');
    expect(await provider.provideCompletionItems(asDoc(doc), doc.positionOf('<di', 3), token, ctx())).toEqual([]);
    expect(exec).not.toHaveBeenCalled();
  });

  it('can be switched off with teloce.completion.html', async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (k: string, d?: unknown) => (k === 'html' ? false : d) } as never);
    const doc = new FakeDocument(VEL, 'teloce', '/w/App.vel');
    expect(await provider.provideCompletionItems(asDoc(doc), doc.positionOf('<di', 3), token, ctx())).toEqual([]);
    expect(exec).not.toHaveBeenCalled();
  });

  it('survives the service failing or returning nothing', async () => {
    const doc = new FakeDocument(VEL, 'teloce', '/w/App.vel');
    const at = doc.positionOf('<di', 3);
    exec.mockRejectedValue(new Error('no service'));
    expect(await provider.provideCompletionItems(asDoc(doc), at, token, ctx())).toEqual([]);
    exec.mockResolvedValue(undefined as never);
    expect(await provider.provideCompletionItems(asDoc(doc), at, token, ctx())).toEqual([]);
  });
});

describe('hover forwarding', () => {
  it('returns the HTML or CSS hover for a position in the template or style', async () => {
    const doc = new FakeDocument(VEL, 'teloce', '/w/App.vel');
    const hover = { contents: ['A div'] };
    exec.mockResolvedValue([hover] as never);
    expect(await provider.provideHover(asDoc(doc), doc.positionOf('<di', 2))).toBe(hover);
    expect(exec.mock.calls[0][0]).toBe('vscode.executeHoverProvider');
  });
  it('is quiet in the script, in .html files, and when the service has nothing', async () => {
    const vel = new FakeDocument(VEL, 'teloce', '/w/App.vel');
    expect(await provider.provideHover(asDoc(vel), vel.positionOf('export'))).toBeUndefined();
    const html = new FakeDocument('<template><p/></template>', 'html', '/w/a.html');
    expect(await provider.provideHover(asDoc(html), html.positionOf('<p'))).toBeUndefined();
    exec.mockResolvedValue([] as never);
    expect(await provider.provideHover(asDoc(vel), vel.positionOf('<di', 2))).toBeUndefined();
  });
});

describe('registration', () => {
  it('registers the virtual document provider and keeps it fresh as you type', () => {
    provider.register([{ language: 'teloce' }]);
    expect(vscode.workspace.registerTextDocumentContentProvider).toHaveBeenCalledWith(VIRTUAL_SCHEME, expect.objectContaining({ provideTextDocumentContent: expect.any(Function) }));
    expect(vscode.languages.registerCompletionItemProvider).toHaveBeenCalledWith([{ language: 'teloce' }], provider, ...FORWARD_TRIGGERS);
  });

  it('serves the virtual text: the template only, same offsets', () => {
    provider.register([{ language: 'teloce' }]);
    const doc = new FakeDocument(VEL, 'teloce', '/w/App.vel');
    (vscode.workspace as { textDocuments: unknown[] }).textDocuments = [doc];
    const content = vi.mocked(vscode.workspace.registerTextDocumentContentProvider).mock.calls.at(-1)![1] as { provideTextDocumentContent(u: unknown): string };
    const uri = vscode.Uri.from({ scheme: VIRTUAL_SCHEME, path: '/App.vel.html', query: encodeURIComponent(doc.uri.toString()) });
    const text = content.provideTextDocumentContent(uri);
    expect(text.length).toBe(VEL.length);
    expect(text).toContain('<di');
    expect(text).not.toContain('export default');
    expect(content.provideTextDocumentContent(vscode.Uri.from({ scheme: VIRTUAL_SCHEME, path: '/bad.txt', query: 'x' }))).toBe('');
  });

  it('disposes everything it registered', () => {
    const sub = { dispose: vi.fn() };
    vi.mocked(vscode.workspace.registerTextDocumentContentProvider).mockReturnValueOnce(sub as never);
    provider.register([{ language: 'teloce' }]);
    provider.dispose();
    expect(sub.dispose).toHaveBeenCalled();
  });
});
