/**
 * The checks `teloce lint` performs, run on the live editor text (so they work
 * on unsaved changes and on component `.html` files, which `teloce lint` does
 * not read). Rules mirror teloce-py's `cli/lint.py`:
 *
 *  - empty `<template></template>`
 *  - a `<for>` / `v-for` loop without a key
 *  - empty `{{ }}` interpolations
 *
 * ("Missing <script> section" is not repeated here: the compiler already
 * warns about it.)
 */

import { scanBlocks } from '../sfc/blocks.js';
import { scanTemplateTags } from './locations.js';
import type { Located } from './locations.js';

export interface LintFinding extends Located {
  message: string;
  code: string;
}

const KEY_ATTR = /(?:^|\s)(?::|v-bind:)?key\s*=/i;

export function lintComponent(text: string): LintFinding[] {
  const findings: LintFinding[] = [];
  const template = scanBlocks(text).find((b) => b.tag === 'template');
  if (!template) return findings;

  const body = text.slice(template.contentStart, template.contentEnd);

  if (body.trim() === '') {
    findings.push({
      start: template.tagStart,
      end: Math.max(template.tagStart + 1, template.contentStart),
      message: 'Empty <template> section',
      code: 'teloce-lint/empty-template',
    });
  }

  for (const tag of scanTemplateTags(text, template.contentStart, template.contentEnd)) {
    if (tag.kind === 'close') continue;
    const source = text.slice(tag.start, tag.end);
    const isForTag = tag.name.toLowerCase() === 'for';
    const vFor = /\sv-for\s*=/i.exec(source);
    if (!isForTag && !vFor) continue;
    if (KEY_ATTR.test(source.slice(1 + tag.name.length))) continue;

    // Underline `<for` or the `v-for` attribute, whichever makes the loop.
    const start = isForTag ? tag.start : tag.start + vFor!.index + 1;
    const length = isForTag ? 1 + tag.name.length : 'v-for'.length;
    findings.push({
      start,
      end: start + length,
      message: 'For loop missing "key" attribute. Add :key="item.id" so list items keep their identity.',
      code: 'teloce-lint/for-key',
    });
  }

  const empty = /\{\{\s*\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = empty.exec(body))) {
    const start = template.contentStart + m.index;
    findings.push({
      start,
      end: start + m[0].length,
      message: 'Empty interpolation: add an expression inside {{ }}.',
      code: 'teloce-lint/empty-interpolation',
    });
  }

  return findings.sort((a, b) => a.start - b.start);
}
