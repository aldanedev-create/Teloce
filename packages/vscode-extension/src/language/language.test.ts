import { describe, expect, it } from 'vitest';
import { getContext, getHoverTarget } from './context.js';
import { FILTERS } from './filters.generated.js';
import { candidatesFor, describeAttribute, describeFilter, describeMember, describeScriptKey, describeTag } from './lookup.js';
import { membersOfComponent } from './scriptMembers.js';

const COMPONENT = `<template>
  <div>
    <p v-if="ready" class="x">{{ title | up }}</p>
    <button @click.pre="save" :class="cls">Go</button>
  </div>
</template>
<script>
export default {
  props: { title: String },
  data() { return { ready: true, cls: 'a' }; },
  methods: { save() {} },
  mou
};
</script>
`;
/** Context at the position just after `needle` (or at its start with before=true). */
const ctx = (needle: string, text = COMPONENT, delta = needle.length) => getContext(text, text.indexOf(needle) + delta);
const members = membersOfComponent(COMPONENT);
const labels = (c: ReturnType<typeof ctx>) => candidatesFor(c, members).map((x) => x.label);

describe('getContext', () => {
  it('interpolation: names, and filters after a pipe', () => {
    expect(ctx('{{ ', COMPONENT, 3)).toMatchObject({ kind: 'interpolation', afterPipe: false, prefix: '' });
    expect(ctx('title | up')).toMatchObject({ kind: 'interpolation', afterPipe: true, prefix: 'up' });
  });
  it('is not an interpolation after a closing }}', () => {
    expect(getContext('<template><p>{{ a }} x</p></template>', '<template><p>{{ a }} x'.length).kind).toBe('none');
  });
  it('does not treat || as a filter pipe', () => {
    expect(getContext('<template>{{ a || b</template>', '<template>{{ a || b'.length)).toMatchObject({ kind: 'interpolation', afterPipe: false });
  });
  it('member access after a dot gives nothing', () => {
    expect(getContext('<template>{{ user.na</template>', '<template>{{ user.na'.length).kind).toBe('none');
  });
  it('attribute names, with the tag', () => {
    expect(getContext('<template><button @cl</button></template>', '<template><button @cl'.length)).toMatchObject({ kind: 'attr-name', tag: 'button', prefix: '@cl' });
  });
  it('modifiers after a dot', () => {
    expect(ctx('@click.pre')).toMatchObject({ kind: 'modifier', attr: '@click', prefix: 'pre' });
  });
  it('transition helper arguments', () => {
    expect(getContext('<template><li transition:fa</li></template>', '<template><li transition:fa'.length)).toMatchObject({ kind: 'directive-arg', directive: 'transition', prefix: 'fa' });
  });
  it('expression attribute values', () => {
    expect(ctx('v-if="re')).toMatchObject({ kind: 'attr-value', attr: 'v-if', expression: true, prefix: 're' });
    expect(ctx('class="x')).toMatchObject({ kind: 'attr-value', attr: 'class', expression: false });
  });
  it('tag names, and top-level block names', () => {
    expect(getContext('<template><di</template>', '<template><di'.length)).toMatchObject({ kind: 'tag-name', prefix: 'di', topLevel: false });
    expect(getContext('<templ', 6)).toMatchObject({ kind: 'tag-name', topLevel: true });
  });
  it('script keys at the top of the component options only', () => {
    expect(ctx('mou')).toMatchObject({ kind: 'script-key', prefix: 'mou' });
    const nested = '<script>\nexport default {\n  data() {\n    ret\n  }\n};\n</script>';
    expect(getContext(nested, nested.indexOf('ret') + 3).kind).toBe('none');
  });
  it('nothing in style blocks, comments or closing tags', () => {
    const s = '<template/>\n<style>\n.a { col';
    expect(getContext(s, s.length).kind).toBe('none');
    expect(getContext('<template></di', '<template></di'.length).kind).toBe('none');
  });
});

describe('completion candidates', () => {
  it('suggests the component\'s own state inside {{ }}', () => {
    expect(labels(ctx('{{ ', COMPONENT, 3))).toEqual(expect.arrayContaining(['title', 'ready', 'cls', 'save', '$event']));
  });
  it('suggests the real teloce-py filters after a pipe', () => {
    const out = candidatesFor({ kind: 'interpolation', prefix: '', start: 0, afterPipe: true }, members);
    expect(out.map((c) => c.label).sort()).toEqual(FILTERS.map((f) => f.name).sort());
    expect(out.find((c) => c.label === 'currency')?.documentation).toContain('currency');
  });
  it('filters by prefix, case-insensitively', () => {
    expect(labels({ kind: 'interpolation', prefix: 'UP', start: 0, afterPipe: true })).toEqual(['uppercase']);
  });
  it('suggests directives, shorthands, events and special attributes', () => {
    const l = labels({ kind: 'attr-name', tag: 'div', prefix: '', start: 0 });
    expect(l).toEqual(expect.arrayContaining(['v-if', 'v-for', 'v-model', ':key', '@click', 'poll', 'transition:', 'use:']));
  });
  it('adds condition / each for the original <if> / <for> tags', () => {
    expect(labels({ kind: 'attr-name', tag: 'if', prefix: 'cond', start: 0 })).toEqual(['condition']);
    expect(labels({ kind: 'attr-name', tag: 'for', prefix: 'ea', start: 0 })).toEqual(['each']);
  });
  it('suggests event and model modifiers', () => {
    expect(labels({ kind: 'modifier', attr: '@submit', prefix: '', start: 0 })).toEqual(['prevent', 'stop', 'once', 'self', 'enter']);
    expect(labels({ kind: 'modifier', attr: 'v-model', prefix: '', start: 0 })).toEqual(['trim', 'number', 'lazy']);
    expect(labels({ kind: 'modifier', attr: 'class', prefix: '', start: 0 })).toEqual([]);
  });
  it('suggests transition helpers and events for v-on:', () => {
    expect(labels({ kind: 'directive-arg', directive: 'in', prefix: '', start: 0 })).toEqual(['fade', 'slide', 'scale']);
    expect(labels({ kind: 'directive-arg', directive: 'v-on', prefix: 'cl', start: 0 })).toEqual(['click']);
  });
  it('suggests names in expression values but not in plain attributes', () => {
    expect(labels({ kind: 'attr-value', tag: 'p', attr: 'v-if', prefix: 're', start: 0, expression: true })).toEqual(['ready']);
    expect(labels({ kind: 'attr-value', tag: 'p', attr: 'class', prefix: '', start: 0, expression: false })).toEqual([]);
  });
  it('suggests component options and lifecycle hooks in the script', () => {
    expect(labels({ kind: 'script-key', prefix: 'mou', start: 0 })).toEqual(['mounted']);
    expect(labels({ kind: 'script-key', prefix: '', start: 0 })).toEqual(expect.arrayContaining(['data', 'methods', 'props', 'created', 'beforeUnmount']));
  });
  it('suggests teloce\'s <if>/<for> tags and the SFC blocks', () => {
    expect(labels({ kind: 'tag-name', prefix: '', start: 0, topLevel: false })).toEqual(['if', 'for', 'slot']);
    expect(labels({ kind: 'tag-name', prefix: '', start: 0, topLevel: true })).toEqual(['template', 'script', 'style']);
  });
  it('every snippet is valid and has documentation', () => {
    for (const kind of ['attr-name', 'script-key'] as const) {
      for (const c of candidatesFor({ kind, tag: 'div', prefix: '', start: 0 } as never, members)) {
        expect(c.documentation, c.label).toBeTruthy();
        if (c.snippet) expect(c.snippet.split('${').length - 1, c.label).toBe((c.snippet.match(/\$\{\d+/g) ?? []).length);
      }
    }
  });
});

describe('hover', () => {
  const target = (needle: string, delta = 1) => getHoverTarget(COMPONENT, COMPONENT.indexOf(needle) + delta);
  it('finds attributes with their modifiers', () => {
    expect(target('@click.pre')).toMatchObject({ kind: 'attribute', name: '@click.pre' });
    expect(target('v-if')).toMatchObject({ kind: 'attribute', name: 'v-if' });
  });
  it('finds filters, and component names in expressions', () => {
    expect(target('| up', 3)).toMatchObject({ kind: 'filter', name: 'up' });
    expect(target('title |', 2)).toMatchObject({ kind: 'identifier', name: 'title' });
    expect(target('"ready"', 2)).toMatchObject({ kind: 'identifier', name: 'ready' });
  });
  it('finds tags and script keys', () => {
    expect(target('<template>', 3)).toMatchObject({ kind: 'tag', name: 'template' });
    expect(target('methods:', 2)).toMatchObject({ kind: 'script-key', name: 'methods' });
  });
  it('is quiet over plain text and nested script words', () => {
    expect(target('Go', 0)).toBeUndefined();
    expect(getHoverTarget('<script>\nexport default {\n  data() { return { methods: 1 }; }\n};\n</script>', 53)).toBeUndefined();
  });
});

describe('descriptions', () => {
  it('documents directives, events, modifiers and bindings', () => {
    expect(describeAttribute('v-for')).toContain('key');
    expect(describeAttribute('@submit.prevent')).toContain('preventDefault');
    expect(describeAttribute('v-model.trim')).toContain('Trims whitespace');
    expect(describeAttribute(':class')).toContain('class');
    expect(describeAttribute('v-on:click')).toContain('click');
    expect(describeAttribute('transition:fade')).toContain('Enter and exit');
    expect(describeAttribute('use:autofocus')).toContain('DOM action');
    expect(describeAttribute('data-id')).toBeUndefined();
  });
  it('documents filters, tags, script keys and members', () => {
    expect(describeFilter('currency')).toContain('currency');
    expect(describeFilter('nope')).toBeUndefined();
    expect(describeTag('script')).toContain('JavaScript');
    expect(describeScriptKey('mounted')).toContain('mounted');
    expect(describeMember('ready', members)).toContain('data');
    expect(describeMember('$emit', members)).toContain('Emit');
    expect(describeMember('zzz', members)).toBeUndefined();
  });
});
