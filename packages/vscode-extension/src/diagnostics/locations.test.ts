import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createLocator, findTagProblems, scanTemplateTags } from './locations.js';

const diag = (message: string, line: number | null = null, column: number | null = null) => ({ message, line, column });
const at = (text: string, d: ReturnType<typeof diag>) => {
  const r = createLocator(text).locate(d);
  return { text: text.slice(r.start, r.end), ...r };
};

describe('scanTemplateTags', () => {
  const tagsOf = (body: string) => {
    const text = `<template>${body}</template>`;
    return scanTemplateTags(text, '<template>'.length, text.length - '</template>'.length).map((t) => `${t.kind}:${t.name}`);
  };

  it('finds open, close, self-closing and void tags', () => {
    expect(tagsOf('<div><br><img src="a"><Card/><p></p></div>')).toEqual([
      'open:div', 'selfclose:br', 'selfclose:img', 'selfclose:Card', 'open:p', 'close:p', 'close:div',
    ]);
  });

  it('ignores comments and tags inside {{ }}', () => {
    expect(tagsOf('<!-- <b> --><p>{{ a < b ? "<i>" : 1 }}</p>')).toEqual(['open:p', 'close:p']);
  });

  it('is not fooled by > inside attribute values', () => {
    expect(tagsOf('<p title="a > b" @click="x => y"></p>')).toEqual(['open:p', 'close:p']);
  });

  it('keeps teloce control tags and directives', () => {
    expect(tagsOf('<if condition="a"><for each="x in xs"></for></if>')).toEqual(['open:if', 'open:for', 'close:for', 'close:if']);
  });
});

describe('findTagProblems (replays the compiler\'s recovery)', () => {
  const problems = (body: string) => {
    const text = `<template>${body}</template>`;
    return findTagProblems(scanTemplateTags(text, 10, text.length - 11));
  };

  it('reports nothing for well-formed markup', () => {
    const p = problems('<div><p>x</p></div>');
    expect(p.mismatches).toEqual([]);
    expect(p.unclosed).toEqual([]);
  });

  it('reports unclosed tags innermost first', () => {
    expect(problems('<div><p>x').unclosed.map((t) => t.name)).toEqual(['p', 'div']);
  });

  it('reports a mismatch, drops the innermost tag, then reports what is still open', () => {
    const p = problems('<div><span>x</div>');
    expect(p.mismatches.map((m) => [m.close.name, m.expected])).toEqual([['div', 'span']]);
    expect(p.unclosed.map((t) => t.name)).toEqual(['div']);
  });

  it('treats a stray closing tag with nothing open as a mismatch', () => {
    expect(problems('</p>').mismatches).toHaveLength(1);
  });
});

describe('locating diagnostics', () => {
  it('puts "Missing closing tag" on the unclosed opening tag', () => {
    const text = '<template>\n<div>\n<p>{{ msg }}\n</template>\n<script>\nexport default {};\n</script>\n';
    expect(at(text, diag('Missing closing tag </p>')).text).toBe('<p');
    expect(at(text, diag('Missing closing tag </div>')).text).toBe('<div');
  });

  it('puts "Mismatched closing tag" on the closing tag, and the leftover on the open tag', () => {
    const text = '<script>export default {};</script>\n<template>\n\n  <div>\n    <span>x\n  </div>\n</template>\n';
    expect(at(text, diag('Mismatched closing tag </div>; expected </span>')).text).toBe('</div>');
    expect(at(text, diag('Missing closing tag </div>')).text).toBe('<div');
  });

  it('maps two unclosed tags with the same name to different places, in order', () => {
    const text = '<template><section><p>a</section><p>b</template>';
    const locator = createLocator(text);
    const a = locator.locate(diag('Missing closing tag </p>'));
    const b = locator.locate(diag('Missing closing tag </p>'));
    expect(a.start).not.toBe(b.start);
  });

  it('puts section problems on the first line', () => {
    const text = '<script>\nexport default {};\n</script>\n';
    const r = at(text, diag('Missing <template> section in a.vel'));
    expect(r.start).toBe(0);
    expect(r.text).toBe('<script>');
    expect(at(text, diag('No sections found in .vel file')).start).toBe(0);
    expect(at('<template><p/></template>', diag('No <script> section found in x.vel')).start).toBe(0);
  });

  describe('script errors (line/column are relative to the trimmed script)', () => {
    it('line 1 is the first non-blank line, not the <script> tag', () => {
      // Real compiler output: "Error parsing script: Unclosed delimiter '{' at line 1, column 16"
      const text = '<template>\n  <p>x</p>\n</template>\n<script>\nexport default {\n  data() { return { a: 1 ;\n  }\n};\n</script>\n';
      const r = at(text, diag("Error parsing script: Unclosed delimiter '{' at line 1, column 16.", 1, 16));
      expect(r.text).toBe('{');
      expect(r.start).toBe(text.indexOf('export default {') + 'export default '.length);
    });

    it('works when the code starts on the same line as <script>', () => {
      const text = '<template><p/></template>\n<script>export default { data() { return { a: 1 ;</script>\n';
      const r = at(text, diag('Error parsing script: Unclosed delimiter', 1, 34));
      expect(r.start).toBe(text.indexOf('return {') + 'return '.length);
    });

    it('maps later lines with plain line/column', () => {
      const text = '<template><p/></template>\n<script>\nconst a = 1;\nconst b = oops(;\n</script>\n';
      const r = at(text, diag('Error parsing script: bad token', 2, 11));
      expect(r.start).toBe(text.indexOf('oops'));
      expect(r.text).toBe('oops');
    });

    it('falls back to the <script> tag when the line is out of range', () => {
      const text = '<template><p/></template>\n<script>\nexport default {};\n</script>\n';
      expect(at(text, diag('Error parsing script: x', 99, 1)).text).toBe('<script>');
    });

    it('falls back to the <script> tag when there is no line', () => {
      const text = '<template><p/></template>\n<script lang="ts">\nexport default {};\n</script>\n';
      expect(at(text, diag('JavaScript failed to parse')).text).toBe('<script lang="ts">');
    });
  });

  describe('style errors', () => {
    it('maps a CSS position to the selector', () => {
      const text = '<template><p/></template>\n<script>export default {};</script>\n<style scoped>\n.a { color: red\n</style>\n';
      const r = at(text, diag('Unclosed CSS rule starting at line 1, column 1', 1, 1));
      expect(r.text).toBe('.a');
    });

    it('puts a position-less CSS warning on the <style> tag', () => {
      const text = '<template><p/></template>\n<style scoped>\np{color:red}\n</style>\n';
      expect(at(text, diag("Possible missing semicolons before closing brace: ['color']")).text).toBe('<style scoped>');
      expect(at(text, diag('Unbalanced braces: 1 opening, 0 closing')).text).toBe('<style scoped>');
    });

    it('falls back to the template tag when there is no <style>', () => {
      expect(at('<template><p/></template>', diag('Unbalanced braces: 1 opening, 0 closing')).text).toBe('<template>');
    });
  });

  it('treats other line numbers as plain file lines', () => {
    const text = 'line one\nline two here\n';
    expect(at(text, diag('Something odd', 2, 6)).text).toBe('two');
  });

  it('puts an unlocatable diagnostic on the template tag, then the first line', () => {
    expect(at('<template><p/></template>', diag('Something unusual')).text).toBe('<template>');
    expect(at('plain text', diag('Something unusual')).start).toBe(0);
  });

  it('never returns an empty or out-of-range span', () => {
    for (const text of ['', 'x', '<template></template>']) {
      for (const d of [diag('a'), diag('a', 1, 1), diag('Error parsing script', 5, 5), diag('Missing closing tag </p>')]) {
        const r = createLocator(text).locate(d);
        expect(r.end).toBeGreaterThan(r.start);
        expect(r.start).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

// ---- against the real teloce-py compiler (skipped when it is not installed) ----

const script = fileURLToPath(new URL('../../python/check.py', import.meta.url));
function realCheck(source: string, filename: string) {
  const out = spawnSync('python3', [script], { input: JSON.stringify({ source, filename }), encoding: 'utf8' });
  try {
    return JSON.parse(out.stdout);
  } catch {
    return undefined;
  }
}
const probe = realCheck('<template><p/></template>', 'probe.vel');
const hasTeloce = probe?.ok === true;

describe.skipIf(!hasTeloce)('against the real teloce-py compiler', () => {
  const all = (r: any) => [...r.diagnostics.errors, ...r.diagnostics.warnings];

  it('underlines the unclosed tags it reports', () => {
    const text = '<template>\n  <div>\n    <p>{{ msg }}\n</template>\n<script>\nexport default {};\n</script>\n';
    const result = realCheck(text, '/tmp/unclosed.vel');
    const found = all(result).filter((d) => /Missing closing tag/.test(d.message));
    expect(found.length).toBe(2);
    const spots = found.map((d) => at(text, d).text);
    expect(spots).toEqual(expect.arrayContaining(['<p', '<div']));
  });

  it('underlines a script syntax error in the script, not at the top of the file', () => {
    const text = '<template>\n  <p>x</p>\n</template>\n<script>\nexport default {\n  data() { return { a: 1 ;\n  }\n};\n</script>\n';
    const result = realCheck(text, '/tmp/badjs.vel');
    const err = result.diagnostics.errors.find((d: any) => /script/i.test(d.message));
    expect(err).toBeDefined();
    const r = createLocator(text).locate(err);
    expect(r.start).toBeGreaterThan(text.indexOf('<script>'));
    expect(r.start).toBeLessThan(text.indexOf('</script>'));
    expect(text[r.start]).toBe('{');
  });

  it('underlines a CSS error in the style block', () => {
    const text = '<template><p/></template>\n<script>export default {};</script>\n<style scoped>\n.a { color: red\n</style>\n';
    const result = realCheck(text, '/tmp/sty.vel');
    const err = result.diagnostics.errors.find((d: any) => /CSS/i.test(d.message));
    expect(err).toBeDefined();
    expect(at(text, err).text).toBe('.a');
  });

  it('puts a missing-<template> error on line one, for .vel and .html', () => {
    for (const name of ['/tmp/x.vel', '/tmp/x.html']) {
      const text = '<script>\nexport default {};\n</script>\n';
      const result = realCheck(text, name);
      const err = result.diagnostics.errors.find((d: any) => /Missing <template/.test(d.message));
      expect(err, name).toBeDefined();
      expect(at(text, err).start).toBe(0);
    }
  });

  it('every diagnostic the compiler reports lands inside the file', () => {
    const samples = [
      '',
      '<template>\n<div>\n</template>',
      '<template><p/></template>\n<script>\nexport default { data() { return { a: 1 ;\n</script>',
      '<template><p/></template>\n<style>\n.a {\n</style>',
      '<script>export default {};</script>',
    ];
    for (const text of samples) {
      const result = realCheck(text, '/tmp/s.vel');
      for (const d of all(result)) {
        const r = createLocator(text).locate(d);
        expect(r.start, text).toBeGreaterThanOrEqual(0);
        expect(r.end, text).toBeGreaterThan(r.start);
        expect(r.start, text).toBeLessThanOrEqual(Math.max(text.length, 1));
      }
    }
  });
});
