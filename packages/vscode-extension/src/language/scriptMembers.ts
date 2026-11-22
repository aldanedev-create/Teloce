/**
 * Reads a component's script and lists what the template can use:
 * the keys of `data()`, `computed`, `methods`, `props` (and `setup()`'s return).
 *
 * This is a tolerant reader, not a JavaScript parser: it walks the text
 * skipping strings, template literals, comments and regexes-in-doubt, and
 * tracks bracket depth. It never throws; on anything odd it returns less.
 */

import { scanBlocks } from '../sfc/blocks.js';

export interface ComponentMembers {
  data: string[];
  computed: string[];
  methods: string[];
  props: string[];
  setup: string[];
}

const EMPTY = (): ComponentMembers => ({ data: [], computed: [], methods: [], props: [], setup: [] });

const OPEN = '{[(';
const CLOSE = '}])';

/** Index just past a string / template literal / comment starting at i, or i if none. */
function skipLiteral(text: string, i: number): number {
  const ch = text[i];
  if (ch === '/' && text[i + 1] === '/') {
    const nl = text.indexOf('\n', i);
    return nl === -1 ? text.length : nl;
  }
  if (ch === '/' && text[i + 1] === '*') {
    const end = text.indexOf('*/', i + 2);
    return end === -1 ? text.length : end + 2;
  }
  if (ch === '"' || ch === "'" || ch === '`') {
    for (let j = i + 1; j < text.length; j++) {
      if (text[j] === '\\') j++;
      else if (text[j] === ch) return j + 1;
      else if (ch === '`' && text[j] === '$' && text[j + 1] === '{') {
        // skip the ${ … } expression, which may contain nested braces / strings
        let depth = 1;
        j += 2;
        while (j < text.length && depth > 0) {
          const next = skipLiteral(text, j);
          if (next !== j) j = next;
          else {
            if (text[j] === '{') depth++;
            else if (text[j] === '}') depth--;
            j++;
          }
        }
        j--;
      }
    }
    return text.length;
  }
  return i;
}

/** Index of the bracket that closes the one at `open`, or -1. */
function matchBracket(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const skipped = skipLiteral(text, i);
    if (skipped !== i) {
      i = skipped - 1;
      continue;
    }
    if (OPEN.includes(text[i])) depth++;
    else if (CLOSE.includes(text[i]) && --depth === 0) return i;
  }
  return -1;
}

const IDENT = /[A-Za-z_$][\w$]*/y;
const KEY_PREFIXES = new Set(['async', 'get', 'set']);

/** The property names directly inside the object literal opened at `open` (`{`). */
export function readObjectKeys(text: string, open: number): { key: string; valueStart: number }[] {
  const close = matchBracket(text, open);
  const end = close === -1 ? text.length : close;
  const out: { key: string; valueStart: number }[] = [];
  let i = open + 1;

  const skipSpace = () => {
    for (;;) {
      while (i < end && /\s/.test(text[i])) i++;
      const next = skipLiteral(text, i);
      if (next !== i && (text[i] === '/')) i = next;
      else break;
    }
  };

  while (i < end) {
    skipSpace();
    if (i >= end) break;

    // spread: ...other
    if (text.startsWith('...', i)) {
      i = skipValue(text, i + 3, end);
      continue;
    }

    let key: string | undefined;
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      const after = skipLiteral(text, i);
      key = text.slice(i + 1, after - 1);
      i = after;
    } else if (ch === '[') {
      // computed key: [expr]
      const closeBracket = matchBracket(text, i);
      i = closeBracket === -1 ? end : closeBracket + 1;
    } else if (ch === '*') {
      i++; // generator method
      continue;
    } else {
      IDENT.lastIndex = i;
      const m = IDENT.exec(text);
      if (!m) {
        i = skipValue(text, i, end);
        continue;
      }
      key = m[0];
      i += key.length;
      skipSpace();
      // `async foo() {}` / `get foo() {}`: the real name follows the prefix
      if (KEY_PREFIXES.has(key)) {
        IDENT.lastIndex = i;
        const next = IDENT.exec(text);
        if (next && text[i] !== '(' && text[i] !== ':' && text[i] !== ',') {
          key = next[0];
          i += key.length;
          skipSpace();
        }
      }
    }

    if (key !== undefined) out.push({ key, valueStart: i });
    i = skipValue(text, i, end);
  }
  return out;
}

/** Skips a property value / method up to the next top-level comma. */
function skipValue(text: string, from: number, end: number): number {
  let i = from;
  while (i < end) {
    const skipped = skipLiteral(text, i);
    if (skipped !== i) {
      i = skipped;
      continue;
    }
    if (OPEN.includes(text[i])) {
      const close = matchBracket(text, i);
      i = close === -1 ? end : close + 1;
      continue;
    }
    if (text[i] === ',') return i + 1;
    i++;
  }
  return end;
}

function firstNonSpace(text: string, from: number): number {
  let i = from;
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
}

/** The `{` that starts an object value, after `key:` or a method's `( … ) {`. */
function objectAfter(text: string, valueStart: number): number {
  let i = firstNonSpace(text, valueStart);
  if (text[i] === ':') i = firstNonSpace(text, i + 1);
  if (text[i] === '{') return i;
  return -1;
}

/** The `{` of the object a function returns: `data() { return { … } }`. */
function returnedObject(text: string, valueStart: number): number {
  const i = firstNonSpace(text, valueStart);
  let body = -1;
  if (text[i] === '(') {
    const closeParen = matchBracket(text, i);
    if (closeParen === -1) return -1;
    body = text.indexOf('{', closeParen);
  } else if (text[i] === ':') {
    // data: function () { … }  /  data: () => ({ … })  /  data: { … }
    const j = firstNonSpace(text, i + 1);
    if (text[j] === '{') return j;
    const arrow = /^(?:async\s+)?(?:function\s*\w*\s*)?\([^)]*\)\s*(?:=>\s*)?/.exec(text.slice(j));
    if (!arrow) return -1;
    const after = firstNonSpace(text, j + arrow[0].length);
    if (text[after] === '(') {
      const inner = firstNonSpace(text, after + 1);
      return text[inner] === '{' ? inner : -1;
    }
    body = after;
  }
  if (body === -1 || text[body] !== '{') return -1;

  const bodyEnd = matchBracket(text, body);
  const inside = text.slice(body, bodyEnd === -1 ? text.length : bodyEnd);
  const ret = /\breturn\s*\(?\s*\{/.exec(inside);
  if (!ret) return -1;
  return body + ret.index + ret[0].lastIndexOf('{');
}

/** Names in `props: ['a', 'b']` or `props: { a: …, b: … }`. */
function propNames(text: string, valueStart: number): string[] {
  let i = firstNonSpace(text, valueStart);
  if (text[i] === ':') i = firstNonSpace(text, i + 1);
  if (text[i] === '{') return readObjectKeys(text, i).map((k) => k.key);
  if (text[i] === '[') {
    const close = matchBracket(text, i);
    const inner = text.slice(i + 1, close === -1 ? text.length : close);
    return [...inner.matchAll(/(["'])([\w$-]+)\1/g)].map((m) => m[2]);
  }
  return [];
}

export function extractMembers(script: string): ComponentMembers {
  const result = EMPTY();
  try {
    const m = /export\s+default\s*(?:defineComponent\s*\()?\s*\{/.exec(script);
    if (!m) return result;
    const open = m.index + m[0].lastIndexOf('{');

    for (const { key, valueStart } of readObjectKeys(script, open)) {
      if (key === 'data') {
        const obj = returnedObject(script, valueStart);
        if (obj !== -1) result.data = readObjectKeys(script, obj).map((k) => k.key);
      } else if (key === 'setup') {
        const obj = returnedObject(script, valueStart);
        if (obj !== -1) result.setup = readObjectKeys(script, obj).map((k) => k.key);
      } else if (key === 'computed' || key === 'methods') {
        const obj = objectAfter(script, valueStart);
        if (obj !== -1) result[key] = readObjectKeys(script, obj).map((k) => k.key);
      } else if (key === 'props') {
        result.props = propNames(script, valueStart);
      }
    }
  } catch {
    /* tolerant by design */
  }
  return result;
}

/** Members of the first `<script>` block of a whole component file. */
export function membersOfComponent(text: string): ComponentMembers {
  const script = scanBlocks(text).find((b) => b.tag === 'script');
  return script ? extractMembers(text.slice(script.contentStart, script.contentEnd)) : EMPTY();
}

/** Every name the template may reference, with where it comes from. */
export function templateNames(members: ComponentMembers): { name: string; origin: keyof ComponentMembers }[] {
  const seen = new Set<string>();
  const out: { name: string; origin: keyof ComponentMembers }[] = [];
  for (const origin of ['props', 'data', 'computed', 'methods', 'setup'] as const) {
    for (const name of members[origin]) {
      if (!seen.has(name)) {
        seen.add(name);
        out.push({ name, origin });
      }
    }
  }
  return out;
}

/**
 * Bracket depth at `offset` inside the `export default { … }` object:
 * 1 means "directly in the component options" (where `data`, `methods`,
 * `mounted` … go). Undefined when outside it, or inside a string / comment.
 */
export function depthInDefaultExport(script: string, offset: number): number | undefined {
  const m = /export\s+default\s*(?:defineComponent\s*\()?\s*\{/.exec(script);
  if (!m) return undefined;
  const open = m.index + m[0].lastIndexOf('{');
  if (offset <= open) return undefined;

  let depth = 1;
  for (let i = open + 1; i < offset; i++) {
    const skipped = skipLiteral(script, i);
    if (skipped !== i) {
      if (skipped > offset) return undefined; // inside a string or comment
      i = skipped - 1;
      continue;
    }
    const c = script[i];
    if (OPEN.includes(c)) depth++;
    else if (CLOSE.includes(c) && --depth === 0) return undefined;
  }
  return depth;
}
