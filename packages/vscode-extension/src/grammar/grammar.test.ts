import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { INITIAL, Registry, parseRawGrammar, type IGrammar } from 'vscode-textmate';
import { createOnigScanner, createOnigString, loadWASM } from 'vscode-oniguruma';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../..', import.meta.url));
const tm = fs.realpathSync(path.join(root, 'node_modules/tm-grammars'));
const FILES: Record<string, string> = {
  'source.teloce': path.join(root, 'syntaxes/teloce.tmLanguage.json'),
  'source.js': path.join(tm, 'grammars/javascript.json'),
  'source.ts': path.join(tm, 'grammars/typescript.json'),
  'source.css': path.join(tm, 'grammars/css.json'),
  'source.css.scss': path.join(tm, 'grammars/scss.json'),
  'source.css.less': path.join(tm, 'grammars/less.json'),
};

let grammar: IGrammar;
beforeAll(async () => {
  const wasm = fs.readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm'));
  await loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer);
  const registry = new Registry({
    onigLib: Promise.resolve({ createOnigScanner: (p: string[]) => createOnigScanner(p), createOnigString: (s: string) => createOnigString(s) }),
    loadGrammar: async (scope) => (FILES[scope] ? parseRawGrammar(fs.readFileSync(FILES[scope], 'utf8'), FILES[scope]) : null),
  });
  grammar = (await registry.loadGrammar('source.teloce'))!;
});

interface Tok { text: string; scopes: string[] }

function tokenize(source: string): Tok[] {
  const out: Tok[] = [];
  let stack = INITIAL;
  for (const line of source.split('\n')) {
    const r = grammar.tokenizeLine(line, stack);
    for (const t of r.tokens) out.push({ text: line.slice(t.startIndex, t.endIndex), scopes: t.scopes });
    out.push({ text: '\n', scopes: [] });
    stack = r.ruleStack;
  }
  return out;
}

/** Scopes of the first token whose text is exactly `text` (or the nth). */
function scopesOf(toks: Tok[], text: string, nth = 0): string[] {
  const hits = toks.filter((t) => t.text === text);
  if (hits.length <= nth) throw new Error(`no token "${text}" (${nth}) in: ${toks.map((t) => JSON.stringify(t.text)).join(' ')}`);
  return hits[nth].scopes;
}
const has = (toks: Tok[], text: string, scope: string, nth = 0) => scopesOf(toks, text, nth).some((s) => s === scope || s.startsWith(scope + '.'));

const wrap = (template: string, script = 'export default {};', style = '') =>
  `<template>\n${template}\n</template>\n<script>\n${script}\n</script>\n${style}`;

describe('structure', () => {
  let toks: Tok[];
  beforeAll(() => {
    toks = tokenize(wrap('<div class="a"></div>', 'export default { data() { return { n: 1 }; } };', '<style scoped>\np { color: red; }\n</style>'));
  });

  it('names the three blocks', () => {
    expect(has(toks, 'template', 'entity.name.tag.block.template.teloce')).toBe(true);
    expect(has(toks, 'script', 'entity.name.tag.block.script.teloce')).toBe(true);
    expect(has(toks, 'style', 'entity.name.tag.block.style.teloce')).toBe(true);
  });

  it('highlights the script as JavaScript', () => {
    expect(has(toks, 'export', 'keyword.control.export')).toBe(true);
    expect(scopesOf(toks, 'export')).toContain('source.js');
    expect(has(toks, 'return', 'keyword.control')).toBe(true);
  });

  it('highlights the style as CSS, with scoped on the tag', () => {
    expect(has(toks, 'color', 'support.type.property-name.css')).toBe(true);
    expect(has(toks, 'red', 'support.constant.color')).toBe(true);
    expect(has(toks, 'scoped', 'entity.other.attribute-name')).toBe(true);
  });

  it('does not keep highlighting as JavaScript after </script>', () => {
    const t = tokenize('<script>\nconst a = 1;\n</script>\n<template>\n<p>const b = 2;</p>\n</template>');
    const after = t.filter((x) => x.text.includes('const b'));
    expect(after.length).toBeGreaterThan(0);
    for (const x of after) expect(x.scopes.some((s) => s.includes('source.js'))).toBe(false);
  });
});

describe('script languages', () => {
  it('uses the TypeScript grammar for lang="ts"', () => {
    const t = tokenize('<script lang="ts">\nconst n: number = 1;\ninterface A { b: string }\n</script>');
    expect(scopesOf(t, 'number')).toEqual(expect.arrayContaining(['source.ts']));
    expect(has(t, 'interface', 'storage.type.interface')).toBe(true);
    expect(has(t, 'lang', 'entity.other.attribute-name')).toBe(true);
  });
  it('also for lang="typescript" and lang=\'tsx\'', () => {
    for (const lang of ['typescript', "tsx"]) {
      const t = tokenize(`<script lang='${lang}'>\nconst n: number = 1;\n</script>`);
      expect(scopesOf(t, 'const')).toContain('source.ts');
    }
  });
  it('uses plain JavaScript for lang="js" and no lang', () => {
    expect(scopesOf(tokenize('<script lang="js">\nconst a = 1;\n</script>'), 'const')).toContain('source.js');
    expect(scopesOf(tokenize('<script>\nconst a = 1;\n</script>'), 'const')).not.toContain('source.ts');
  });
  it('supports scss and less in <style>', () => {
    expect(scopesOf(tokenize('<style lang="scss">\n$c: red;\n.a { .b { color: $c; } }\n</style>'), 'color').join(' ')).toContain('scss');
    expect(scopesOf(tokenize('<style lang="less">\n@c: red;\n.a { color: @c; }\n</style>'), 'color').join(' ')).toContain('less');
  });
  it('copes with empty blocks', () => {
    for (const src of ['<script></script>', '<style></style>', '<template></template>', '<script>', '<template>\n<div']) {
      expect(() => tokenize(src)).not.toThrow();
    }
  });
});

describe('template markup', () => {
  it('distinguishes html, component and control tags', () => {
    const t = tokenize(wrap('<div><UserCard/><if condition="ok"><slot></slot></if><for each="x in xs"></for></div>'));
    expect(has(t, 'div', 'entity.name.tag.html')).toBe(true);
    expect(has(t, 'UserCard', 'entity.name.tag.component.teloce')).toBe(true);
    expect(has(t, 'if', 'entity.name.tag.control.teloce')).toBe(true);
    expect(has(t, 'for', 'entity.name.tag.control.teloce')).toBe(true);
    expect(has(t, 'slot', 'entity.name.tag.slot.teloce')).toBe(true);
  });
  it('colours closing tags like opening ones', () => {
    const t = tokenize(wrap('<UserCard></UserCard>'));
    expect(has(t, 'UserCard', 'entity.name.tag.component.teloce', 1)).toBe(true);
  });
  it('highlights comments and entities', () => {
    const t = tokenize(wrap('<!-- note --><p>a &amp; b</p>'));
    expect(has(t, ' note ', 'comment.block.html')).toBe(true);
    expect(has(t, '&amp;', 'constant.character.entity')).toBe(true);
  });
  it('plain attributes get names and strings', () => {
    const t = tokenize(wrap('<a href="/x" target=\'_blank\'>l</a>'));
    expect(has(t, 'href', 'entity.other.attribute-name.html')).toBe(true);
    expect(has(t, '/x', 'string.quoted.double.html')).toBe(true);
    expect(has(t, '_blank', 'string.quoted.single.html')).toBe(true);
  });
});

describe('interpolation and filters', () => {
  it('highlights {{ expr }} as JavaScript', () => {
    const t = tokenize(wrap('<p>{{ count + 1 }}</p>'));
    expect(has(t, '{{', 'punctuation.definition.interpolation.begin.teloce')).toBe(true);
    expect(has(t, '}}', 'punctuation.definition.interpolation.end.teloce')).toBe(true);
    expect(scopesOf(t, 'count')).toContain('meta.embedded.expression.teloce');
    expect(has(t, '+', 'keyword.operator.arithmetic')).toBe(true);
    expect(has(t, '1', 'constant.numeric')).toBe(true);
  });
  it('highlights filters after a pipe', () => {
    const t = tokenize(wrap('<p>{{ price | currency }}</p>'));
    expect(has(t, '|', 'keyword.operator.filter.pipe.teloce')).toBe(true);
    expect(has(t, 'currency', 'support.function.filter.teloce')).toBe(true);
  });
  it('chains filters and keeps their arguments as JavaScript', () => {
    const t = tokenize(wrap("<p>{{ name | trim | truncate(20) }}</p>"));
    expect(has(t, 'trim', 'support.function.filter.teloce')).toBe(true);
    expect(has(t, 'truncate', 'support.function.filter.teloce')).toBe(true);
    expect(has(t, '20', 'constant.numeric')).toBe(true);
  });
  it('does not mistake || for a filter pipe', () => {
    const t = tokenize(wrap('<p>{{ a || b }}</p>'));
    expect(t.some((x) => x.scopes.includes('support.function.filter.teloce'))).toBe(false);
    expect(has(t, '||', 'keyword.operator.logical')).toBe(true);
  });
  it('handles strings, ternaries and method calls inside', () => {
    const t = tokenize(wrap("<p>{{ ok ? 'yes' : items.length }}</p>"));
    expect(has(t, 'yes', 'string.quoted.single')).toBe(true);
    expect(has(t, 'length', 'support.variable.property')).toBe(true);
  });
});

describe('directives', () => {
  it('v-if and its expression', () => {
    const t = tokenize(wrap('<p v-if="ready && !busy">x</p>'));
    expect(has(t, 'v-if', 'entity.other.attribute-name.directive.teloce')).toBe(true);
    expect(scopesOf(t, 'ready')).toContain('meta.embedded.expression.teloce');
    expect(has(t, '&&', 'keyword.operator.logical')).toBe(true);
  });
  it('v-for with the in keyword and the loop variables', () => {
    const t = tokenize(wrap('<li v-for="item in items" :key="item.id">x</li>'));
    expect(has(t, 'in', 'keyword.operator.loop.teloce')).toBe(true);
    expect(scopesOf(t, 'items')).toContain('meta.embedded.expression.teloce');
    expect(has(t, 'key', 'variable.parameter.directive-argument.teloce')).toBe(true);
  });
  it('the original <for each> and <if condition> forms', () => {
    const t = tokenize(wrap('<for each="u of users"><if condition="u.active"></if></for>'));
    expect(has(t, 'each', 'entity.other.attribute-name.directive')).toBe(false); // plain-looking name, expression value
    expect(has(t, 'of', 'keyword.operator.loop.teloce')).toBe(true);
    expect(scopesOf(t, 'active')).toContain('meta.embedded.expression.teloce');
  });
  it('shorthand bind: the colon is punctuation and the name an argument', () => {
    const t = tokenize(wrap('<p :class="{ on: isOn }">x</p>'));
    expect(has(t, ':', 'punctuation.definition.attribute-shorthand.teloce')).toBe(true);
    expect(has(t, 'class', 'variable.parameter.directive-argument.teloce')).toBe(true);
    expect(scopesOf(t, 'isOn')).toContain('meta.embedded.expression.teloce');
  });
  it('events: @ shorthand, argument, modifiers and statements', () => {
    const t = tokenize(wrap('<form @submit.prevent.once="save(); done = true">x</form>'));
    expect(has(t, '@', 'punctuation.definition.attribute-shorthand.teloce')).toBe(true);
    expect(has(t, 'submit', 'variable.parameter.directive-argument.teloce')).toBe(true);
    expect(has(t, '.prevent', 'constant.other.modifier.teloce')).toBe(true);
    expect(has(t, '.once', 'constant.other.modifier.teloce')).toBe(true);
    expect(has(t, '=', 'keyword.operator.assignment', 1)).toBe(true); // statements are allowed in handlers (nth 0 is the attribute's own =)
  });
  it('v-on: and v-bind: long forms', () => {
    const t = tokenize(wrap('<a v-on:click="go" v-bind:href="url">x</a>'));
    expect(has(t, 'v-on', 'entity.other.attribute-name.directive.teloce')).toBe(true);
    expect(has(t, 'click', 'variable.parameter.directive-argument.teloce')).toBe(true);
    expect(has(t, 'v-bind', 'entity.other.attribute-name.directive.teloce')).toBe(true);
    expect(scopesOf(t, 'url')).toContain('meta.embedded.expression.teloce');
  });
  it('v-model with modifiers', () => {
    const t = tokenize(wrap('<input v-model.trim.number="age">'));
    expect(has(t, 'v-model', 'entity.other.attribute-name.directive.teloce')).toBe(true);
    expect(has(t, '.trim', 'constant.other.modifier.teloce')).toBe(true);
    expect(has(t, '.number', 'constant.other.modifier.teloce')).toBe(true);
  });
  it('transitions and actions: transition:fade, in:/out:, use:', () => {
    const t = tokenize(wrap('<li transition:fade="{ duration: 150 }" use:autofocus in:slide out:scale>x</li>'));
    expect(has(t, 'transition', 'entity.other.attribute-name.directive.teloce')).toBe(true);
    expect(has(t, 'fade', 'variable.parameter.directive-argument.teloce')).toBe(true);
    expect(has(t, '150', 'constant.numeric')).toBe(true);
    expect(has(t, 'use', 'entity.other.attribute-name.directive.teloce')).toBe(true);
    expect(has(t, 'autofocus', 'variable.parameter.directive-argument.teloce')).toBe(true);
    expect(has(t, 'slide', 'variable.parameter.directive-argument.teloce')).toBe(true);
  });
  it('valueless directives: v-else, v-scrolly, animate:flip', () => {
    const t = tokenize(wrap('<p v-else>a</p><section v-scrolly></section><li animate:flip></li>'));
    expect(has(t, 'v-else', 'entity.other.attribute-name.directive.teloce')).toBe(true);
    expect(has(t, 'v-scrolly', 'entity.other.attribute-name.directive.teloce')).toBe(true);
    expect(has(t, 'animate', 'entity.other.attribute-name.directive.teloce')).toBe(true);
    expect(has(t, 'flip', 'variable.parameter.directive-argument.teloce')).toBe(true);
  });
  it('marks poll / live helper attributes', () => {
    const t = tokenize(wrap('<div poll="/api/x" interval="5000" live-target="latest"></div>'));
    expect(has(t, 'poll', 'entity.other.attribute-name.teloce.special')).toBe(true);
    expect(has(t, 'interval', 'entity.other.attribute-name.teloce.special')).toBe(true);
    expect(has(t, 'live-target', 'entity.other.attribute-name.teloce.special')).toBe(true);
  });
  it('a class attribute is a plain string, not an expression', () => {
    const t = tokenize(wrap('<p class="a b">x</p>'));
    expect(scopesOf(t, 'a b')).not.toContain('meta.embedded.expression.teloce');
  });
  it('handles a quote inside the other quote style', () => {
    const t = tokenize(wrap(`<p v-if='a == "b"'>x</p>`));
    expect(has(t, 'b', 'string.quoted.double')).toBe(true);
  });
  it('keeps highlighting after a multi-line tag', () => {
    const t = tokenize(wrap('<button\n  @click="go"\n  :disabled="busy"\n>Go</button>\n<p v-if="after">x</p>'));
    expect(scopesOf(t, 'after')).toContain('meta.embedded.expression.teloce');
  });
});

describe('real components', () => {
  const chat = `<script>
export default {
  data() { return { draft: "", messages: [] }; },
  async mounted() { this.messages = await fetch("/api/messages").then(r => r.json()); },
};
</script>

<template>
  <main class="chat">
    <ul><li v-for="message in messages" :key="message.id">{{ message.text }}</li></ul>
    <form @submit.prevent="send"><input v-model="draft" aria-label="Message" /><button>Send</button></form>
  </main>
</template>

<style scoped>
.chat { max-width: 40rem; margin: 3rem auto; font: 1rem system-ui; }
</style>
`;
  it('highlights the README chat example fully, script first', () => {
    const t = tokenize(chat);
    expect(has(t, 'async', 'storage.modifier.async')).toBe(true);
    expect(has(t, 'v-for', 'entity.other.attribute-name.directive.teloce')).toBe(true);
    expect(has(t, '.prevent', 'constant.other.modifier.teloce')).toBe(true);
    expect(has(t, 'max-width', 'support.type.property-name.css')).toBe(true);
    expect(scopesOf(t, 'draft', 1)).toContain('meta.embedded.expression.teloce'); // the v-model value
  });
  it('no token is left scoped as an unterminated string or comment at the end of the file', () => {
    const t = tokenize(chat);
    const last = t.filter((x) => x.text.trim()).slice(-3);
    for (const x of last) expect(x.scopes.some((s) => s.startsWith('string.') || s.startsWith('comment.'))).toBe(false);
  });
});

describe('the grammar file', () => {
  const g = JSON.parse(fs.readFileSync(FILES['source.teloce'], 'utf8'));
  it('keeps the scope name and language contribution in sync', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    expect(g.scopeName).toBe('source.teloce');
    expect(pkg.contributes.grammars[0]).toMatchObject({ language: 'teloce', scopeName: 'source.teloce', path: './syntaxes/teloce.tmLanguage.json' });
  });
  it('embeds only grammars VS Code ships', () => {
    const text = JSON.stringify(g);
    const includes = [...text.matchAll(/"include":\s*"(source\.[\w.#]+)"/g)].map((m) => m[1].split('#')[0]);
    expect(new Set(includes)).toEqual(new Set(['source.js', 'source.ts', 'source.css', 'source.css.scss', 'source.css.less']));
  });
});
