/** Documentation lookup and completion candidates, built on the curated data. */

import {
  BIND_SHORTHANDS, DIRECTIVES, EVENTS, EVENT_MODIFIERS, LIFECYCLE_HOOKS, MODEL_MODIFIERS, SCRIPT_OPTIONS,
  SFC_BLOCKS, SPECIAL_ATTRIBUTES, TAGS, TEMPLATE_GLOBALS, TRANSITION_HELPERS, type Entry,
} from './directives.js';
import { FILTERS } from './filters.generated.js';
import { templateNames, type ComponentMembers } from './scriptMembers.js';
import type { Context } from './context.js';

export interface Candidate {
  label: string;
  kind: 'directive' | 'event' | 'attribute' | 'modifier' | 'filter' | 'tag' | 'member' | 'keyword' | 'snippet';
  detail: string;
  documentation: string;
  /** Snippet text; undefined means insert the label as-is. */
  snippet?: string;
}

const from = (entries: Entry[], kind: Candidate['kind'], strip = ''): Candidate[] =>
  entries.map((x) => ({ label: strip ? x.name.slice(strip.length) : x.name, kind, detail: x.detail, documentation: x.documentation, snippet: x.snippet }));

const filterEntries: Entry[] = FILTERS.map((f) => ({ name: f.name, detail: 'Filter', documentation: f.description + `\n\nUse: \`{{ value | ${f.name} }}\`` }));

const ORIGIN_LABEL: Record<keyof ComponentMembers, string> = { data: 'data', computed: 'computed', methods: 'method', props: 'prop', setup: 'setup' };

const startsWith = (c: Candidate, prefix: string) => c.label.toLowerCase().startsWith(prefix.toLowerCase());

export function candidatesFor(context: Context, members: ComponentMembers): Candidate[] {
  switch (context.kind) {
    case 'tag-name':
      return (context.topLevel ? from(SFC_BLOCKS, 'tag') : from(TAGS, 'tag')).filter((c) => startsWith(c, context.prefix));

    case 'attr-name': {
      const all = [
        ...from(DIRECTIVES, 'directive'),
        ...from(BIND_SHORTHANDS, 'attribute'),
        ...from(EVENTS, 'event'),
        ...from(SPECIAL_ATTRIBUTES, 'attribute'),
      ];
      if (context.tag.toLowerCase() === 'if') all.unshift({ label: 'condition', kind: 'attribute', detail: 'Condition', documentation: 'Expression that decides whether the block renders.', snippet: 'condition="${1:ready}"' });
      if (context.tag.toLowerCase() === 'for') all.unshift({ label: 'each', kind: 'attribute', detail: 'Loop', documentation: 'Loop expression: `item in items`.', snippet: 'each="${1:item} in ${2:items}"' });
      return all.filter((c) => startsWith(c, context.prefix));
    }

    case 'modifier': {
      const base = context.attr;
      const list = base.startsWith('@') || base.startsWith('v-on:') ? EVENT_MODIFIERS : base.startsWith('v-model') || base === ':model' ? MODEL_MODIFIERS : [];
      return from(list, 'modifier').filter((c) => startsWith(c, context.prefix));
    }

    case 'directive-arg': {
      const d = context.directive;
      const list =
        d === 'transition' || d === 'in' || d === 'out' ? from(TRANSITION_HELPERS, 'keyword')
        : d === 'v-on' ? from(EVENTS, 'event', '@')
        : d === 'v-bind' ? from(BIND_SHORTHANDS, 'attribute', ':')
        : d === 'animate' ? [{ label: 'flip', kind: 'keyword' as const, detail: 'FLIP', documentation: 'Animates a `v-for` row to its new position when the list reorders.' }]
        : [];
      return list.filter((c) => startsWith(c, context.prefix));
    }

    case 'interpolation':
      if (context.afterPipe) return from(filterEntries, 'filter').filter((c) => startsWith(c, context.prefix));
      return [...memberCandidates(members), ...from(TEMPLATE_GLOBALS, 'member')].filter((c) => startsWith(c, context.prefix));

    case 'attr-value': {
      if (!context.expression) return [];
      const list = [...memberCandidates(members), ...from(TEMPLATE_GLOBALS, 'member')];
      return list.filter((c) => startsWith(c, context.prefix));
    }

    case 'script-key':
      return [...from(SCRIPT_OPTIONS, 'keyword'), ...from(LIFECYCLE_HOOKS, 'keyword')].filter((c) => startsWith(c, context.prefix));

    default:
      return [];
  }
}

function memberCandidates(members: ComponentMembers): Candidate[] {
  return templateNames(members).map((n) => ({
    label: n.name,
    kind: 'member' as const,
    detail: ORIGIN_LABEL[n.origin],
    documentation: `Component ${ORIGIN_LABEL[n.origin]} \`${n.name}\``,
  }));
}

// ---- hover text ------------------------------------------------------------

const find = (list: Entry[], name: string) => list.find((x) => x.name === name);

export function describeAttribute(fullName: string): string | undefined {
  const [base, ...mods] = fullName.split('.');
  let entry: Entry | undefined = find(DIRECTIVES, base) ?? find(SPECIAL_ATTRIBUTES, base) ?? find(BIND_SHORTHANDS, base) ?? find(EVENTS, base);

  if (!entry && base.startsWith('@')) entry = { name: base, detail: 'Event listener', documentation: `Handler for the \`${base.slice(1)}\` event.` };
  if (!entry && base.startsWith('v-on:')) entry = { name: base, detail: 'Event listener', documentation: `Handler for the \`${base.slice(5)}\` event. Shorthand: \`@${base.slice(5)}\`.` };
  if (!entry && base.startsWith('v-bind:')) entry = { name: base, detail: 'Bound attribute', documentation: `Binds \`${base.slice(7)}\` to an expression. Shorthand: \`:${base.slice(7)}\`.` };
  if (!entry && base.startsWith(':')) entry = { name: base, detail: 'Bound attribute', documentation: `Binds the \`${base.slice(1)}\` attribute to an expression.` };
  if (!entry) {
    const m = /^(transition|in|out|use|animate):/.exec(base);
    if (m) entry = find(SPECIAL_ATTRIBUTES, `${m[1]}:`) ?? find(SPECIAL_ATTRIBUTES, base);
  }
  if (!entry) return undefined;

  const lines = [`**${entry.name}** — ${entry.detail}`, '', entry.documentation];
  const modifierDocs = [...EVENT_MODIFIERS, ...MODEL_MODIFIERS];
  for (const m of mods) {
    const doc = modifierDocs.find((x) => x.name === m);
    if (doc) lines.push('', `\`.${m}\` — ${doc.documentation}`);
  }
  return lines.join('\n');
}

export function describeFilter(name: string): string | undefined {
  const f = FILTERS.find((x) => x.name === name);
  return f ? `**${f.name}** — filter\n\n${f.description}\n\n\`{{ value | ${f.name} }}\`` : undefined;
}

export function describeTag(name: string): string | undefined {
  const e = find(SFC_BLOCKS, name) ?? find(TAGS, name);
  return e ? `**<${e.name}>** — ${e.detail}\n\n${e.documentation}` : undefined;
}

export function describeScriptKey(name: string): string | undefined {
  const e = find(SCRIPT_OPTIONS, name) ?? find(LIFECYCLE_HOOKS, name);
  return e ? `**${e.name}** — ${e.detail}\n\n${e.documentation}` : undefined;
}

export function describeMember(name: string, members: ComponentMembers): string | undefined {
  const hit = templateNames(members).find((n) => n.name === name);
  if (hit) return `**${name}** — component ${ORIGIN_LABEL[hit.origin]}`;
  const g = find(TEMPLATE_GLOBALS, name);
  return g ? `**${g.name}** — ${g.detail}\n\n${g.documentation}` : undefined;
}
