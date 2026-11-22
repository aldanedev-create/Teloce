import { describe, expect, it } from 'vitest';
import { lintComponent } from './lint.js';

const wrap = (body: string) => `<template>${body}</template>\n<script>\nexport default {};\n</script>\n`;
const lint = (text: string) => lintComponent(text).map((f) => ({ code: f.code, text: text.slice(f.start, f.end) }));

describe('lintComponent', () => {
  it('is quiet for a clean component', () => {
    expect(lint(wrap('<ul><li v-for="t in tasks" :key="t.id">{{ t.name }}</li></ul>'))).toEqual([]);
  });

  describe('loops without a key', () => {
    it('flags v-for on an element, underlining v-for', () => {
      expect(lint(wrap('<li v-for="t in tasks">x</li>'))).toEqual([{ code: 'teloce-lint/for-key', text: 'v-for' }]);
    });

    it('flags the original <for> tag, underlining <for', () => {
      expect(lint(wrap('<for each="t in tasks">x</for>'))).toEqual([{ code: 'teloce-lint/for-key', text: '<for' }]);
    });

    it.each([':key="t.id"', 'key="x"', 'v-bind:key="t.id"'])('accepts %s', (key) => {
      expect(lint(wrap(`<li v-for="t in tasks" ${key}>x</li>`))).toEqual([]);
      expect(lint(wrap(`<for each="t in tasks" ${key}>x</for>`))).toEqual([]);
    });

    it('accepts the key written before v-for', () => {
      expect(lint(wrap('<li :key="t.id" v-for="t in tasks">x</li>'))).toEqual([]);
    });

    it('does not confuse another attribute ending in "key" (e.g. monkey)', () => {
      expect(lint(wrap('<li v-for="t in tasks" monkey="1">x</li>')).map((f) => f.code)).toEqual(['teloce-lint/for-key']);
    });

    it('finds every loop', () => {
      expect(lint(wrap('<li v-for="a in as">x</li><for each="b in bs">y</for>'))).toHaveLength(2);
    });

    it('ignores v-for that only appears in text or a comment', () => {
      expect(lint(wrap('<p>write v-for="x in y" in a template</p><!-- <li v-for="a in b"> -->'))).toEqual([]);
    });

    it('does not flag closing tags', () => {
      expect(lint(wrap('<for each="t in ts" :key="t">x</for>'))).toEqual([]);
    });
  });

  describe('empty interpolations', () => {
    it('flags {{ }} and {{}}, underlining each', () => {
      expect(lint(wrap('<p>{{ }} and {{}}</p>'))).toEqual([
        { code: 'teloce-lint/empty-interpolation', text: '{{ }}' },
        { code: 'teloce-lint/empty-interpolation', text: '{{}}' },
      ]);
    });

    it('does not flag a real expression', () => {
      expect(lint(wrap('<p>{{ a }}</p>'))).toEqual([]);
    });
  });

  describe('empty template', () => {
    it('flags an empty or whitespace-only template, on its tag', () => {
      expect(lint('<template></template>\n<script>export default {};</script>')).toEqual([
        { code: 'teloce-lint/empty-template', text: '<template>' },
      ]);
      expect(lint('<template>\n  \n</template>').map((f) => f.code)).toEqual(['teloce-lint/empty-template']);
    });
  });

  it('does nothing without a template block (the compiler reports that)', () => {
    expect(lint('<script>export default {};</script>')).toEqual([]);
    expect(lint('')).toEqual([]);
  });

  it('reports findings in file order', () => {
    const text = wrap('<p>{{ }}</p><li v-for="a in b">x</li>');
    const starts = lintComponent(text).map((f) => f.start);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });
});
