/**
 * What is the cursor in? Drives which completions and hovers make sense.
 * Pure text in, plain data out (no VS Code types), so it is easy to test.
 */

import { scanBlocks, type Block } from '../sfc/blocks.js';
import { depthInDefaultExport } from './scriptMembers.js';

export type Context =
  | { kind: 'none' }
  | { kind: 'tag-name'; prefix: string; start: number; topLevel: boolean }
  | { kind: 'attr-name'; tag: string; prefix: string; start: number }
  | { kind: 'modifier'; attr: string; prefix: string; start: number }
  | { kind: 'directive-arg'; directive: string; prefix: string; start: number }
  | { kind: 'attr-value'; tag: string; attr: string; prefix: string; start: number; expression: boolean }
  | { kind: 'interpolation'; prefix: string; start: number; afterPipe: boolean }
  | { kind: 'script-key'; prefix: string; start: number };

const NONE: Context = { kind: 'none' };

/** Directive names whose value is a JavaScript expression. */
function isExpressionAttribute(tag: string, attr: string): boolean {
  if (attr.startsWith(':') || attr.startsWith('@') || attr.startsWith('v-')) return true;
  if (/^(transition|in|out|use):/.test(attr)) return true;
  const t = tag.toLowerCase();
  return (t === 'if' && attr === 'condition') || (t === 'for' && attr === 'each');
}

function blockAt(blocks: Block[], offset: number): Block | undefined {
  return blocks.find((b) => offset >= b.contentStart && offset <= b.contentEnd);
}

/** Start of the `<` of the tag the offset is inside, if it is inside an unfinished or open tag. */
function enclosingTagStart(text: string, from: number, offset: number): number {
  const lt = text.lastIndexOf('<', offset - 1);
  if (lt < from) return -1;
  if (text.startsWith('<!--', lt)) return -1;

  let quote: string | null = null;
  for (let i = lt + 1; i < offset; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return -1; // the tag closed before the cursor
    }
  }
  return lt;
}

export function getContext(text: string, offset: number): Context {
  const blocks = scanBlocks(text);
  const block = blockAt(blocks, offset);

  // Not inside a block: only a new top-level block tag makes sense.
  if (!block) {
    const before = text.slice(0, offset);
    const m = /<([\w-]*)$/.exec(before);
    return m ? { kind: 'tag-name', prefix: m[1], start: offset - m[1].length, topLevel: true } : NONE;
  }

  if (block.tag === 'style') return NONE;

  if (block.tag === 'script') {
    const script = text.slice(block.contentStart, block.contentEnd);
    const rel = offset - block.contentStart;
    if (depthInDefaultExport(script, rel) !== 1) return NONE;
    const lineStart = script.lastIndexOf('\n', rel - 1) + 1;
    const line = script.slice(lineStart, rel);
    const m = /^\s*([\w$]*)$/.exec(line);
    return m ? { kind: 'script-key', prefix: m[1], start: offset - m[1].length } : NONE;
  }

  // ---- template ----
  // {{ interpolation }}
  const open = text.lastIndexOf('{{', offset - 1);
  if (open >= block.contentStart && !text.slice(open, offset).includes('}}')) {
    const lt = text.lastIndexOf('<', offset - 1);
    const gt = text.lastIndexOf('>', offset - 1);
    if (!(lt > open && lt > gt)) {
      const expr = text.slice(open + 2, offset);
      const afterPipe = /(^|[^|])\|\s*[\w$]*$/.test(expr);
      const prefix = /[\w$]*$/.exec(expr)![0];
      if (expr.charAt(expr.length - prefix.length - 1) === '.' && !afterPipe) return NONE; // member access
      return { kind: 'interpolation', prefix, start: offset - prefix.length, afterPipe };
    }
  }

  const lt = enclosingTagStart(text, block.contentStart, offset);
  if (lt === -1) return NONE;

  const tagText = text.slice(lt + 1, offset);
  if (tagText.startsWith('/')) return NONE;
  if (!/^[A-Za-z]/.test(tagText) && tagText !== '') return NONE;

  // still typing the tag name
  if (!/\s/.test(tagText)) {
    return { kind: 'tag-name', prefix: tagText, start: lt + 1, topLevel: false };
  }

  const tag = /^[\w:.-]+/.exec(tagText)![0];

  // inside a quoted value?
  let quote: string | null = null;
  let valueStart = -1;
  for (let i = tag.length; i < tagText.length; i++) {
    const ch = tagText[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      valueStart = i + 1;
    }
  }

  if (quote) {
    const beforeQuote = tagText.slice(0, valueStart - 1);
    const am = /([^\s=]+)\s*=\s*$/.exec(beforeQuote);
    if (!am) return NONE;
    const attr = am[1];
    const value = tagText.slice(valueStart);
    const prefix = /[\w$]*$/.exec(value)![0];
    const expression = isExpressionAttribute(tag, attr);
    if (expression && value.charAt(value.length - prefix.length - 1) === '.') return NONE;
    return { kind: 'attr-value', tag, attr, prefix, start: offset - prefix.length, expression };
  }

  // an attribute name being typed
  const nm = /[^\s="'<>]*$/.exec(tagText)![0];
  if (/=\s*$/.test(tagText)) return NONE; // right after `=`, before the quote
  const start = offset - nm.length;

  const dot = nm.indexOf('.');
  if (dot !== -1) {
    return { kind: 'modifier', attr: nm.slice(0, dot), prefix: nm.slice(nm.lastIndexOf('.') + 1), start: offset - (nm.length - nm.lastIndexOf('.') - 1) };
  }
  const arg = /^(transition|in|out|use|animate|v-on|v-bind):(.*)$/.exec(nm);
  if (arg) return { kind: 'directive-arg', directive: arg[1], prefix: arg[2], start: offset - arg[2].length };

  return { kind: 'attr-name', tag, prefix: nm, start };
}

// ---------------------------------------------------------------------------

export type HoverTarget =
  | { kind: 'tag'; name: string; start: number; end: number }
  | { kind: 'attribute'; name: string; start: number; end: number }
  | { kind: 'filter'; name: string; start: number; end: number }
  | { kind: 'script-key'; name: string; start: number; end: number }
  | { kind: 'identifier'; name: string; start: number; end: number };

/** The run of characters matching `chars` around `offset`. */
function tokenAround(text: string, offset: number, chars: RegExp): { text: string; start: number; end: number } | undefined {
  let start = offset;
  let end = offset;
  while (start > 0 && chars.test(text[start - 1])) start--;
  while (end < text.length && chars.test(text[end])) end++;
  return start === end ? undefined : { text: text.slice(start, end), start, end };
}

export function getHoverTarget(text: string, offset: number): HoverTarget | undefined {
  const blocks = scanBlocks(text);

  // block tag names: <template>, <script>, <style>
  for (const b of blocks) {
    const nameStart = b.tagStart + 1;
    if (offset >= nameStart && offset <= nameStart + b.tag.length) {
      return { kind: 'tag', name: b.tag, start: nameStart, end: nameStart + b.tag.length };
    }
  }

  const block = blockAt(blocks, offset);
  if (!block) return undefined;

  if (block.tag === 'script') {
    const script = text.slice(block.contentStart, block.contentEnd);
    const rel = offset - block.contentStart;
    const tok = tokenAround(script, rel, /[\w$]/);
    if (!tok || depthInDefaultExport(script, tok.start) !== 1) return undefined;
    // a key: at the start of its line (after whitespace)
    const lineStart = script.lastIndexOf('\n', tok.start - 1) + 1;
    if (!/^\s*(async\s+)?$/.test(script.slice(lineStart, tok.start))) return undefined;
    return { kind: 'script-key', name: tok.text, start: block.contentStart + tok.start, end: block.contentStart + tok.end };
  }
  if (block.tag !== 'template') return undefined;

  // {{ expr | filter }}
  const open = text.lastIndexOf('{{', offset);
  if (open >= block.contentStart && !text.slice(open, offset).includes('}}')) {
    const close = text.indexOf('}}', offset);
    if (close !== -1) {
      const tok = tokenAround(text, offset, /[\w$]/);
      if (tok && tok.start > open + 1) {
        const before = text.slice(open + 2, tok.start);
        if (/(^|[^|])\|\s*$/.test(before)) return { kind: 'filter', name: tok.text, ...pos(tok) };
        if (!before.endsWith('.')) return { kind: 'identifier', name: tok.text, ...pos(tok) };
      }
      return undefined;
    }
  }

  // inside a tag: tag name, attribute name, or an expression value
  const lt = enclosingTagStart(text, block.contentStart, offset + 1);
  if (lt === -1) return undefined;
  const tagEnd = text.indexOf('>', offset);
  const tagText = text.slice(lt + 1, tagEnd === -1 ? text.length : tagEnd);
  const rel = offset - (lt + 1);

  const nameMatch = /^\/?[\w:.-]+/.exec(tagText);
  if (nameMatch && rel <= nameMatch[0].length) {
    const raw = nameMatch[0].replace(/^\//, '');
    const start = lt + 1 + (nameMatch[0].length - raw.length);
    return { kind: 'tag', name: raw, start, end: start + raw.length };
  }

  // which attribute / value are we on?
  const attrRe = /([^\s="'<>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g;
  attrRe.lastIndex = nameMatch ? nameMatch[0].length : 0;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(tagText))) {
    const nameStart = m.index;
    const nameEnd = nameStart + m[1].length;
    if (rel >= nameStart && rel <= nameEnd) {
      return { kind: 'attribute', name: m[1], start: lt + 1 + nameStart, end: lt + 1 + nameEnd };
    }
    const value = m[2] ?? m[3];
    if (value !== undefined && isExpressionAttribute(nameMatch?.[0] ?? '', m[1])) {
      const valueStart = m.index + m[0].indexOf(value, m[1].length);
      if (rel >= valueStart && rel <= valueStart + value.length) {
        const tok = tokenAround(text, offset, /[\w$]/);
        if (tok && text[tok.start - 1] !== '.') return { kind: 'identifier', name: tok.text, ...pos(tok) };
      }
    }
  }
  return undefined;
}

function pos(t: { start: number; end: number }) {
  return { start: t.start, end: t.end };
}
