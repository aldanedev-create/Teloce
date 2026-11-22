/**
 * Embedded-language forwarding for `.vel` files.
 *
 * `.vel` is its own language, so VS Code gives it none of the HTML or CSS
 * features. To get them without re-implementing them, the template (or style)
 * region is exposed as a *virtual document* that VS Code treats as real HTML
 * (or CSS), and completion/hover requests are forwarded to its built-in
 * services. The virtual text keeps every offset and line of the original
 * (everything outside the region is blanked), so positions map 1:1.
 */

import { scanBlocks } from '../sfc/blocks.js';

export type Region = 'html' | 'css';

export const VIRTUAL_SCHEME = 'teloce-embedded';
const EXT: Record<Region, string> = { html: 'html', css: 'css' };

/** Which embedded language, if any, is at `offset`. */
export function regionAt(text: string, offset: number): Region | undefined {
  for (const b of scanBlocks(text)) {
    if (offset >= b.contentStart && offset <= b.contentEnd) {
      if (b.tag === 'template') return 'html';
      if (b.tag === 'style') return 'css';
    }
  }
  return undefined;
}

/** `text` with everything outside the region's blocks replaced by spaces (newlines kept). */
export function virtualContent(text: string, region: Region): string {
  const keep = new Array<boolean>(text.length).fill(false);
  const tag = region === 'html' ? 'template' : 'style';
  for (const b of scanBlocks(text)) {
    if (b.tag !== tag) continue;
    for (let i = b.contentStart; i < b.contentEnd; i++) keep[i] = true;
  }
  let out = '';
  for (let i = 0; i < text.length; i++) out += keep[i] || text[i] === '\n' || text[i] === '\r' ? text[i] : ' ';
  return out;
}

/** `teloce-embedded:/App.vel.html?<original uri>` */
export function virtualUriParts(originalUri: string, fileName: string, region: Region): { path: string; query: string } {
  return { path: `/${fileName}.${EXT[region]}`, query: encodeURIComponent(originalUri) };
}

export function parseVirtualUri(path: string, query: string): { originalUri: string; region: Region } | undefined {
  const region: Region | undefined = path.endsWith('.html') ? 'html' : path.endsWith('.css') ? 'css' : undefined;
  if (!region || !query) return undefined;
  try {
    return { originalUri: decodeURIComponent(query), region };
  } catch {
    return undefined;
  }
}
