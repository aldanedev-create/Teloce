import { describe, expect, it } from 'vitest';
import { parseVirtualUri, regionAt, virtualContent, virtualUriParts } from './virtual.js';

const FILE = `<template>
  <p class="a">{{ msg }}</p>
</template>
<script>
export default { data() { return { msg: 'x' }; } };
</script>
<style scoped>
.a { color: red; }
</style>
`;

describe('regionAt', () => {
  it('is html in the template, css in the style, nothing in the script or outside', () => {
    expect(regionAt(FILE, FILE.indexOf('<p ') + 3)).toBe('html');
    expect(regionAt(FILE, FILE.indexOf('color'))).toBe('css');
    expect(regionAt(FILE, FILE.indexOf('export'))).toBeUndefined();
    expect(regionAt(FILE, 2)).toBeUndefined(); // inside the <template> tag itself
  });
  it('works at the very end of a block', () => {
    expect(regionAt('<template><p/></template>', '<template><p/>'.length)).toBe('html');
  });
});

describe('virtualContent', () => {
  it('keeps only the template, with every offset and line unchanged', () => {
    const v = virtualContent(FILE, 'html');
    expect(v.length).toBe(FILE.length);
    expect(v.split('\n').length).toBe(FILE.split('\n').length);
    expect(v.indexOf('<p class')).toBe(FILE.indexOf('<p class'));
    expect(v).not.toContain('export default');
    expect(v).not.toContain('color');
    expect(v).not.toContain('<template>');
  });
  it('keeps only the style for css', () => {
    const v = virtualContent(FILE, 'css');
    expect(v.indexOf('.a {')).toBe(FILE.indexOf('.a {'));
    expect(v).not.toContain('<p');
    expect(v).not.toContain('export');
  });
  it('keeps several style blocks, and keeps CRLF line endings', () => {
    const text = '<style>\r\na{}\r\n</style>\r\n<style>\r\nb{}\r\n</style>';
    const v = virtualContent(text, 'css');
    expect(v).toContain('a{}');
    expect(v).toContain('b{}');
    expect(v.split('\r\n').length).toBe(text.split('\r\n').length);
  });
  it('is blank when the region does not exist', () => {
    expect(virtualContent('<script>x</script>', 'html').trim()).toBe('');
  });
});

describe('virtual uri', () => {
  it('round-trips the original uri and picks the region from the extension', () => {
    const original = 'file:///c%3A/my%20proj/App.vel';
    const { path, query } = virtualUriParts(original, 'App.vel', 'html');
    expect(path).toBe('/App.vel.html');
    expect(parseVirtualUri(path, query)).toEqual({ originalUri: original, region: 'html' });
    const css = virtualUriParts(original, 'App.vel', 'css');
    expect(parseVirtualUri(css.path, css.query)?.region).toBe('css');
  });
  it('rejects anything it did not make', () => {
    expect(parseVirtualUri('/x.txt', 'q')).toBeUndefined();
    expect(parseVirtualUri('/x.html', '')).toBeUndefined();
    expect(parseVirtualUri('/x.html', '%E0%A4%A')).toBeUndefined();
  });
});
