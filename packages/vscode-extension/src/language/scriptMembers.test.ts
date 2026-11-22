import { describe, expect, it } from 'vitest';
import { extractMembers, membersOfComponent, readObjectKeys, templateNames } from './scriptMembers.js';

const members = (body: string) => extractMembers(`import X from './X.vel';\nexport default ${body};`);

describe('readObjectKeys', () => {
  const keys = (src: string) => readObjectKeys(src, src.indexOf('{')).map((k) => k.key);

  it('reads plain, string, method, async, getter and shorthand keys', () => {
    expect(keys(`{ a: 1, 'b-c': 2, "d": 3, e() {}, async f() {}, get g() { return 1; }, h }`)).toEqual(['a', 'b-c', 'd', 'e', 'f', 'g', 'h']);
  });

  it('skips nested objects, arrays, functions, strings and comments', () => {
    expect(keys(`{ a: { x: 1, y: [1, 2, { z: 3 }] }, // ignored: b\n /* c: 1, */ d: "e: 4, f", g: () => { return { h: 1 }; } }`)).toEqual(['a', 'd', 'g']);
  });

  it('is not confused by commas and braces inside strings or template literals', () => {
    expect(keys('{ a: `x, ${ {b: 1}.b } }, y`, c: \'}\', d: 1 }')).toEqual(['a', 'c', 'd']);
  });

  it('ignores spreads, computed keys and generators without breaking', () => {
    expect(keys(`{ ...other, [dyn]: 1, a: 2, *gen() {}, b: 3 }`)).toEqual(['a', 'gen', 'b']);
  });

  it('tolerates an unterminated object', () => {
    expect(keys(`{ a: 1, b: `)).toEqual(['a', 'b']);
  });

  it('treats a key named async / get / set as a normal key when it is one', () => {
    expect(keys(`{ async: true, get: 1, set() {} }`)).toEqual(['async', 'get', 'set']);
  });
});

describe('extractMembers', () => {
  it('reads data() { return { … } }', () => {
    expect(members(`{ data() { return { count: 0, items: [], user: { name: 'x' } }; } }`).data).toEqual(['count', 'items', 'user']);
  });

  it('reads the common data forms', () => {
    expect(members(`{ data: function () { return { a: 1 }; } }`).data).toEqual(['a']);
    expect(members(`{ data: () => ({ a: 1, b: 2 }) }`).data).toEqual(['a', 'b']);
    expect(members(`{ data: { a: 1 } }`).data).toEqual(['a']);
    expect(members(`{ data() { const x = 1; return { x, y: 2 }; } }`).data).toEqual(['x', 'y']);
  });

  it('reads computed, methods and props', () => {
    const m = members(`{
      props: { title: { type: String, required: true }, compact: Boolean },
      computed: { total() { return 1; }, label: { get() { return 'x'; } } },
      methods: { save() {}, async load() {}, remove: function () {} },
    }`);
    expect(m.props).toEqual(['title', 'compact']);
    expect(m.computed).toEqual(['total', 'label']);
    expect(m.methods).toEqual(['save', 'load', 'remove']);
  });

  it('reads array-style props', () => {
    expect(members(`{ props: ['title', "count"] }`).props).toEqual(['title', 'count']);
  });

  it('reads what setup() returns', () => {
    expect(members(`{ async setup() { const n = 1; return { n, inc() {} }; } }`).setup).toEqual(['n', 'inc']);
  });

  it('handles the whole documented component shape together', () => {
    const m = members(`{
      name: 'Chat',
      components: { Child },
      data() { return { draft: '', messages: [] }; },
      async mounted() { this.messages = await fetch('/x').then(r => r.json()); },
      methods: { async send() { const t = this.draft.trim(); } },
    }`);
    expect(m.data).toEqual(['draft', 'messages']);
    expect(m.methods).toEqual(['send']);
  });

  it('works with defineComponent(...)', () => {
    expect(extractMembers(`export default defineComponent({ data() { return { a: 1 }; } })`).data).toEqual(['a']);
  });

  it('returns nothing, without throwing, for odd or partial input', () => {
    for (const src of ['', 'const a = 1;', 'export default {', 'export default { data() { return { a: ', 'export default someVariable;']) {
      expect(() => extractMembers(src)).not.toThrow();
    }
    expect(extractMembers('export default someVariable;')).toEqual({ data: [], computed: [], methods: [], props: [], setup: [] });
  });

  it('ignores `return {` that is not data\'s return value', () => {
    expect(members(`{ methods: { f() { return { not: 'data' }; } } }`).data).toEqual([]);
  });
});

describe('membersOfComponent', () => {
  it('reads the script block of a whole file', () => {
    const text = `<template><p>{{ msg }}</p></template>\n<script>\nexport default { data() { return { msg: 'hi' }; } };\n</script>`;
    expect(membersOfComponent(text).data).toEqual(['msg']);
  });
  it('returns nothing without a script block', () => {
    expect(membersOfComponent('<template/>').data).toEqual([]);
  });
});

describe('templateNames', () => {
  it('merges sources, once each, keeping where they come from', () => {
    const names = templateNames({ data: ['a', 'dup'], computed: ['b'], methods: ['c', 'dup'], props: ['p'], setup: ['s'] });
    expect(names.map((n) => n.name)).toEqual(['p', 'a', 'dup', 'b', 'c', 's']);
    expect(names.find((n) => n.name === 'dup')?.origin).toBe('data');
  });
});
