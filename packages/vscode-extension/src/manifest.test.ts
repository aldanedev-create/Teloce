/** package.json must agree with the code and the files on disk. */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { registeredCommands } from '../__mocks__/vscode';
import { registerCommands } from './commands.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (rel: string) => fs.existsSync(path.join(root, rel));
const pkg = JSON.parse(read('package.json'));
const contributes = pkg.contributes;
const settings: Record<string, { type: string; default: unknown; description: string; enum?: unknown[] }> = contributes.configuration.properties;

function sourceFiles(dir = path.join(root, 'src')): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.ts$/.test(e.name) && !/\.(test|spec)\.ts$/.test(e.name) ? [p] : [];
  });
}

describe('package.json basics', () => {
  it('has the marketplace fields', () => {
    for (const key of ['name', 'displayName', 'publisher', 'version', 'description', 'engines', 'main']) expect(pkg[key], key).toBeTruthy();
    expect(pkg.main).toBe('./dist/extension.cjs');
    expect(exists(pkg.icon)).toBe(true);
  });
  it('has no runtime dependencies (teloce-py does the work)', () => {
    expect(Object.keys(pkg.dependencies ?? {})).toEqual([]);
  });
  it('has dropped the TypeScript checker and the embedded debugger', () => {
    const text = JSON.stringify(pkg);
    expect(text).not.toContain('teloce.typescript');
    expect(text).not.toContain('@teloce/debugger');
    expect(text).not.toContain('@teloce/language-service');
    expect(text).not.toContain('teloce.format');
  });
  it('activates for Teloce files, .html components and teloce-py projects', () => {
    expect(pkg.activationEvents).toEqual(['onLanguage:teloce', 'onLanguage:html', 'workspaceContains:**/teloce.config.json']);
  });
  it('builds with a single plain bundle', () => {
    const tsup = read('tsup.config.ts');
    expect(tsup).toContain("external: ['vscode']");
    expect(tsup).not.toContain('noExternal');
  });
});

describe('contributions point at real files', () => {
  it('language, configuration and icons', () => {
    const lang = contributes.languages[0];
    expect(lang.id).toBe('teloce');
    expect(lang.extensions).toEqual(expect.arrayContaining(['.vel']));
    expect(() => JSON.parse(read(lang.configuration))).not.toThrow();
    expect(exists(lang.icon.light) && exists(lang.icon.dark)).toBe(true);
  });
  it('grammar, snippets and schema', () => {
    expect(JSON.parse(read(contributes.grammars[0].path)).scopeName).toBe(contributes.grammars[0].scopeName);
    expect(exists(contributes.snippets[0].path)).toBe(true);
    expect(contributes.jsonValidation[0]).toMatchObject({ fileMatch: 'teloce.config.json' });
    expect(exists(contributes.jsonValidation[0].url)).toBe(true);
  });
  it('the language configuration enables hyphenated words and tag auto-indent', () => {
    const lc = JSON.parse(read('language-configuration.json'));
    expect(new RegExp(lc.wordPattern).exec('v-model')![0]).toBe('v-model');
    expect(lc.onEnterRules.length).toBeGreaterThan(0);
  });
});

describe('defaults for new users', () => {
  it('turns Emmet on for .vel files and keeps suggestions on inside strings (attribute values)', () => {
    const defaults = contributes.configurationDefaults;
    expect(defaults['emmet.includeLanguages']).toEqual({ teloce: 'html' });
    expect(defaults['[teloce]']['editor.quickSuggestions'].strings).toBe(true);
  });
  it('keeps .html files in HTML mode unless the user opts in', () => {
    expect(settings['teloce.suggestLanguageMode'].default).toBe(false);
  });
  it('runs the language server by default, with a setting to turn it off', () => {
    expect(settings['teloce.server.enable'].default).toBe(true);
  });
  it('has auto-closing tags and HTML forwarding on by default', () => {
    expect(settings['teloce.autoClosingTags'].default).toBe(true);
    expect(settings['teloce.completion.html'].default).toBe(true);
  });
});

describe('commands', () => {
  it('declares exactly the commands the code registers', () => {
    registeredCommands.clear();
    registerCommands({ subscriptions: [] } as never, { check: async () => 0 } as never);
    const declared = contributes.commands.map((c: { command: string }) => c.command).sort();
    expect(declared).toEqual([...registeredCommands.keys()].sort());
  });
  it('gives every command a title and the Teloce category', () => {
    for (const c of contributes.commands) {
      expect(c.title).toBeTruthy();
      expect(c.category).toBe('Teloce');
    }
  });
});

describe('settings', () => {
  it('uses only settings that are declared', () => {
    const missing: string[] = [];
    for (const file of sourceFiles()) {
      const src = fs.readFileSync(file, 'utf8');
      const sections = [...src.matchAll(/getConfiguration\(\s*'([^']+)'\s*\)/g)].map((m) => m[1]);
      const sectionSettings = [...src.matchAll(/(?:this\.)?setting(?:<[^>]*>)?\(\s*'([^']+)'\s*,\s*'([^']+)'/g)].map((m) => `${m[1]}.${m[2]}`);
      const gets = [...src.matchAll(/\.get(?:<[^>]*>)?\(\s*'([^']+)'/g)].map((m) => m[1]);
      for (const full of sectionSettings) if (!(full in settings)) missing.push(`${path.relative(root, file)}: ${full}`);
      for (const key of gets) if (sections.length && !sections.some((s) => `${s}.${key}` in settings) && !sectionSettings.length) missing.push(`${path.relative(root, file)}: ${key}`);
    }
    expect(missing).toEqual([]);
  });
  it('gives every setting a type, matching default and description', () => {
    for (const [key, def] of Object.entries(settings)) {
      expect(def.description, key).toBeTruthy();
      expect(typeof def.default, key).toBe(def.type);
      if (def.enum) expect(def.enum, key).toContain(def.default);
    }
  });
  it('defaults: checking on, info hidden, lint on', () => {
    expect(settings['teloce.validate.enable'].default).toBe(true);
    expect(settings['teloce.diagnostics.level'].default).toBe('warning');
    expect(settings['teloce.diagnostics.lint'].default).toBe(true);
  });
});

describe('snippets', () => {
  const snippets = JSON.parse(read('snippets/teloce.json')) as Record<string, { prefix: string[]; body: string[]; description: string }>;
  it('have unique prefixes, descriptions and balanced placeholders', () => {
    const seen = new Set<string>();
    for (const [name, s] of Object.entries(snippets)) {
      expect(s.description, name).toBeTruthy();
      for (const p of s.prefix) {
        expect(seen.has(p), `duplicate prefix ${p}`).toBe(false);
        seen.add(p);
      }
      const body = s.body.join('\n');
      expect((body.match(/\$\{/g) ?? []).length, name).toBe((body.match(/\$\{\d+(?::[^}]*)?\}/g) ?? []).length);
    }
  });
  it('cover the teloce-py directives and component shapes', () => {
    const prefixes = Object.values(snippets).flatMap((s) => s.prefix);
    for (const p of ['vel', 'vif', 'vfor', 'vmodel', 'transition', 'poll', 'live', 'props', 'computed']) expect(prefixes).toContain(p);
  });
});

describe('config schema', () => {
  const schema = JSON.parse(read('schemas/teloce.config.schema.json'));
  it('is a valid-looking object schema that allows extra keys (plugins etc.)', () => {
    expect(schema.type).toBe('object');
    expect(schema.additionalProperties).toBe(true);
  });
  const py = spawnSync('python3', ['-c', 'import json;from teloce.project.configuration import ProjectConfiguration as C;print(json.dumps(C()._defaults))'], { encoding: 'utf8' });
  const defaults = py.status === 0 ? JSON.parse(py.stdout) : undefined;
  it.skipIf(!defaults)('describes every key teloce-py really has, with the same defaults', () => {
    for (const [section, values] of Object.entries<Record<string, unknown>>(defaults)) {
      const props = schema.properties[section]?.properties;
      expect(props, section).toBeDefined();
      for (const [key, value] of Object.entries(values)) {
        expect(props[key], `${section}.${key}`).toBeDefined();
        const d = props[key].default;
        if (d !== undefined && typeof value !== 'object') expect(d, `${section}.${key}`).toEqual(value);
      }
    }
  });
});

describe('packaging rules', () => {
  const ignore = read('.vscodeignore');
  it('ships the bundle, the python helper, grammar, snippets, schema and icons', () => {
    for (const line of ['!dist/extension.cjs', '!python/check.py', '!python/teloce_ls.py', '!syntaxes/*.json', '!snippets/*.json', '!schemas/*.json', '!icons/**', '!language-configuration.json']) expect(ignore).toContain(line);
  });
  it('excludes everything else by default (no maps, scripts or tests)', () => {
    expect(ignore.split('\n')[1]).toBe('**');
    expect(ignore).not.toMatch(/^!dist\/\*\*/m);
  });
  it('the python helper and the language server exist', () => {
    expect(exists('python/check.py')).toBe(true);
    expect(exists('python/teloce_ls.py')).toBe(true);
  });
  it('the language server needs nothing but the Python standard library', () => {
    const imports = [...read('python/teloce_ls.py').matchAll(/^(?:import|from)\s+([\w.]+)/gm)].map((m) => m[1].split('.')[0]);
    expect(imports.sort()).toEqual(['bisect', 'json', 'os', 're', 'sys', 'urllib'].concat(['pathlib']).sort());
  });
});
