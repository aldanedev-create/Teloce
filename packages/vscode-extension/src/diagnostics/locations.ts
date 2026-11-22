/**
 * Where in the file does a teloce-py diagnostic belong?
 *
 * teloce-py reports positions inconsistently, so this maps them carefully
 * (all rules below were checked against the real compiler's output):
 *
 *  - Script and style errors carry `line`/`column` that are relative to the
 *    *trimmed content of that block* (line 1 = first non-blank line of the
 *    block, column 1-based).
 *  - Template structure errors ("Missing closing tag </p>", "Mismatched
 *    closing tag </div>; expected </span>") carry no position at all, so the
 *    tag is found by replaying the compiler's own tag-matching.
 *  - Section-level problems ("Missing <template> section") go on the first line.
 */

import { findTagEnd, scanBlocks, type Block } from '../sfc/blocks.js';
import type { RawDiagnostic } from '../python/runner.js';

export interface Located {
  start: number;
  end: number;
}

export interface TagToken {
  name: string;
  kind: 'open' | 'close' | 'selfclose';
  /** Offset of `<`. */
  start: number;
  /** Offset just past `>`. */
  end: number;
}

const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

/** Tags inside [from, to), skipping comments and `{{ }}` interpolations. */
export function scanTemplateTags(text: string, from: number, to: number): TagToken[] {
  const tags: TagToken[] = [];
  let i = from;

  while (i < to) {
    const lt = text.indexOf('<', i);
    const mustache = text.indexOf('{{', i);
    if (lt === -1 || lt >= to) break;

    if (mustache !== -1 && mustache < lt) {
      const close = text.indexOf('}}', mustache + 2);
      if (close === -1) break;
      i = close + 2;
      continue;
    }

    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4);
      i = end === -1 ? to : end + 3;
      continue;
    }

    const m = /^<(\/?)([A-Za-z][\w:.-]*)/.exec(text.slice(lt, lt + 80));
    if (!m) {
      i = lt + 1;
      continue;
    }

    const end = findTagEnd(text, lt + m[0].length);
    if (end === -1 || end >= to + 1) break;

    const name = m[2];
    const selfClosed = text[end - 1] === '/';
    const kind: TagToken['kind'] = m[1]
      ? 'close'
      : selfClosed || VOID_ELEMENTS.has(name.toLowerCase())
        ? 'selfclose'
        : 'open';
    tags.push({ name, kind, start: lt, end: end + 1 });
    i = end + 1;
  }
  return tags;
}

export interface TagProblems {
  /** `</x>` that did not match the innermost open tag. */
  mismatches: { close: TagToken; expected: string }[];
  /** Opening tags never closed, innermost first (the order teloce-py reports them). */
  unclosed: TagToken[];
}

/**
 * Replays teloce-py's recovery: a mismatching close tag is reported and the
 * innermost open tag is dropped; whatever is still open at the end is "missing".
 */
export function findTagProblems(tags: TagToken[]): TagProblems {
  const stack: TagToken[] = [];
  const mismatches: TagProblems['mismatches'] = [];

  for (const tag of tags) {
    if (tag.kind === 'open') {
      stack.push(tag);
    } else if (tag.kind === 'close') {
      const top = stack[stack.length - 1];
      if (top && top.name.toLowerCase() === tag.name.toLowerCase()) {
        stack.pop();
      } else {
        mismatches.push({ close: tag, expected: top?.name ?? '' });
        stack.pop();
      }
    }
  }
  return { mismatches, unclosed: stack.reverse() };
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return starts;
}

function lineIndexOf(starts: number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function createLocator(text: string) {
  const blocks = scanBlocks(text);
  const first = (tag: Block['tag']) => blocks.find((b) => b.tag === tag);
  const template = first('template');
  const script = first('script');
  const style = first('style');
  const starts = lineStarts(text);

  const tags = template ? scanTemplateTags(text, template.contentStart, template.contentEnd) : [];
  const problems = findTagProblems(tags);
  const usedUnclosed = new Set<TagToken>();
  const usedMismatch = new Set<TagToken>();

  const firstLine = (): Located => {
    const end = text.indexOf('\n');
    return { start: 0, end: Math.max(1, end === -1 ? text.length : end) };
  };

  /** `<script …>` / `<style …>` / `<template …>` start tag. */
  const blockTag = (block: Block | undefined): Located | undefined => {
    if (!block) return undefined;
    return { start: block.tagStart, end: Math.max(block.tagStart + 1, block.contentStart) };
  };

  const wordAt = (offset: number, token: RegExp = /^[\w$]+/): Located => {
    const at = Math.min(Math.max(offset, 0), Math.max(text.length - 1, 0));
    const m = token.exec(text.slice(at, at + 80));
    return { start: at, end: at + Math.max(1, m ? m[0].length : 1) };
  };

  /** Position inside a block, as teloce-py counts it (trimmed content, 1-based). */
  const inBlock = (block: Block, line: number, column: number | null | undefined): Located => {
    const content = text.slice(block.contentStart, block.contentEnd);
    const trimmedStart = block.contentStart + (content.length - content.trimStart().length);
    const col = Math.max(1, column ?? 1) - 1;
    // A CSS position usually points at a selector such as `.card:hover`.
    const token = block.tag === 'style' ? /^[^\s{};]+/ : /^[\w$]+/;

    if (line <= 1) return wordAt(trimmedStart + col, token);
    const targetLine = lineIndexOf(starts, trimmedStart) + (line - 1);
    if (targetLine >= starts.length) return blockTag(block) ?? firstLine();
    return wordAt(starts[targetLine] + col, token);
  };

  const absolute = (line: number, column: number | null | undefined): Located => {
    if (line < 1 || line > starts.length) return firstLine();
    return wordAt(starts[line - 1] + Math.max(1, column ?? 1) - 1);
  };

  function locate(d: RawDiagnostic): Located {
    const message = d.message ?? '';

    // Template tag structure: find the real tag.
    const missing = /Missing closing tag <\/([\w:.-]+)>/i.exec(message);
    if (missing) {
      const tag = problems.unclosed.find((t) => t.name.toLowerCase() === missing[1].toLowerCase() && !usedUnclosed.has(t));
      if (tag) {
        usedUnclosed.add(tag);
        return { start: tag.start, end: tag.start + 1 + tag.name.length };
      }
    }
    const mismatch = /Mismatched closing tag <\/([\w:.-]+)>/i.exec(message);
    if (mismatch) {
      const found = problems.mismatches.find((m) => m.close.name.toLowerCase() === mismatch[1].toLowerCase() && !usedMismatch.has(m.close));
      if (found) {
        usedMismatch.add(found.close);
        return { start: found.close.start, end: found.close.end };
      }
    }

    // Whole-file / section problems.
    if (/Missing <template|No sections found|Missing <script|No <script> section/i.test(message)) return firstLine();

    const isScript = /script|javascript/i.test(message);
    const isStyle = /\bcss\b|style|brace|semicolon/i.test(message);

    if (d.line) {
      if (isScript && script) return inBlock(script, d.line, d.column);
      if (isStyle && style) return inBlock(style, d.line, d.column);
      return absolute(d.line, d.column);
    }

    return (
      (isScript ? blockTag(script) : undefined) ??
      (isStyle ? blockTag(style) : undefined) ??
      blockTag(template) ??
      firstLine()
    );
  }

  return { locate, blocks };
}
