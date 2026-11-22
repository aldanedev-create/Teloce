/**
 * What teloce-py's template language offers, for completion and hover.
 * Sourced from teloce-py's docs (directives.md, vel-syntax.md, components.md)
 * and its directive registry. Filters are generated separately
 * (filters.generated.ts) straight from the compiler's filter registry.
 */

export interface Entry {
  name: string;
  /** One-line summary shown next to the completion. */
  detail: string;
  /** Markdown shown in hover and in the completion details. */
  documentation: string;
  /** Snippet inserted by completion (defaults to the name). */
  snippet?: string;
}

const e = (name: string, detail: string, documentation: string, snippet?: string): Entry => ({ name, detail, documentation, snippet });

/** Attributes that are directives on an element. */
export const DIRECTIVES: Entry[] = [
  e('v-if', 'Conditional rendering', 'Renders the element only when the expression is truthy.\n\nOriginal Teloce form: `<if condition="ready">…</if>`.', 'v-if="${1:condition}"'),
  e('v-else-if', 'Else-if branch', 'Branch that follows a `v-if` or `v-else-if` element.', 'v-else-if="${1:condition}"'),
  e('v-else', 'Else branch', 'Renders when the previous `v-if` / `v-else-if` branches did not.'),
  e('v-for', 'List rendering', 'Repeats the element for each item.\n\n```html\n<li v-for="item in items" :key="item.id">{{ item.name }}</li>\n```\n\nAlways add a `:key` so rows keep their identity. Original Teloce form: `<for each="item in items">`.', 'v-for="${1:item} in ${2:items}" :key="${1:item}.${3:id}"'),
  e('v-show', 'Toggle visibility', 'Shows or hides the element with CSS (`display`), keeping it in the DOM. Original form: `:show="visible"`.', 'v-show="${1:visible}"'),
  e('v-model', 'Two-way binding', 'Two-way binding for form controls.\n\nModifiers: `.trim`, `.number`, `.lazy` (commit on `change`). Original form: `:model="email"`.', 'v-model="${1:value}"'),
  e('v-text', 'Set text content', 'Sets the element\'s text content from an expression (safely escaped).', 'v-text="${1:message}"'),
  e('v-html', 'Set HTML content', '**Only use with trusted HTML.** Sets the element\'s inner HTML; untrusted input is an XSS risk.', 'v-html="${1:trustedHtml}"'),
  e('v-bind:', 'Bind an attribute', 'Binds an attribute to an expression: `v-bind:class="classes"`. Shorthand: `:class="classes"`.', 'v-bind:${1:attr}="${2:value}"'),
  e('v-on:', 'Listen to an event', 'Listens to a DOM or component event: `v-on:click="save"`. Shorthand: `@click="save"`.\n\nModifiers: `.prevent`, `.stop`, `.once`, `.self`, `.enter`.', 'v-on:${1:click}="${2:handler}"'),
  e('v-virtual-for', 'Virtualised list', 'Renders only the visible rows of a long list. Uses a fixed row-height estimate and a stable `:key`.\n\n```html\n<div v-virtual-for="row in rows" :key="row.id" item-height="40" overscan="5">{{ row.name }}</div>\n```', 'v-virtual-for="${1:row} in ${2:rows}" :key="${1:row}.${3:id}" item-height="${4:40}" overscan="${5:5}"'),
  e('v-memo', 'Skip unchanged subtree', 'Skips re-rendering this subtree while the memo key is unchanged.\n\n```html\n<div v-memo="record.id + \':\' + record.version">…</div>\n```', 'v-memo="${1:key}"'),
  e('v-data-table', 'Data table', 'Renders a paged table from `rows` and `columns`.\n\n```html\n<div v-data-table="{ rows: rows, columns: columns, pageSize: 20 }"></div>\n```', 'v-data-table="{ rows: ${1:rows}, columns: ${2:columns}, pageSize: ${3:20} }"'),
  e('v-scrolly', 'Scrollytelling container', 'Observes its `v-step` children and emits `teloce:step`.\n\n```html\n<section v-scrolly @step="active = $event.detail.name">\n  <article v-step="intro">Intro</article>\n</section>\n```'),
  e('v-step', 'Scrollytelling step', 'A step inside a `v-scrolly` container.', 'v-step="${1:name}"'),
  e('v-chart-annotation', 'Chart annotation', 'Creates an accessible, library-independent annotation overlay.\n\n```html\n<div v-chart-annotation="{ text: note, x: 50 }"></div>\n```', 'v-chart-annotation="{ text: ${1:note}, x: ${2:50} }"'),
];

/** Plain attributes with special meaning in teloce-py. */
export const SPECIAL_ATTRIBUTES: Entry[] = [
  e('poll', 'Visibility-aware polling', 'Fetches a URL on an interval. Pauses while the page is hidden and retries safely.\n\n```html\n<div poll="/api/summary" interval="10000" poll-target="summary"></div>\n```', 'poll="${1:/api/data}" interval="${2:10000}" poll-target="${3:data}"'),
  e('interval', 'Poll interval (ms)', 'Milliseconds between `poll` requests.', 'interval="${1:10000}"'),
  e('poll-target', 'Where poll data goes', 'The state property that receives the polled response.', 'poll-target="${1:data}"'),
  e('live', 'Live data', 'Subscribes to a WebSocket URL or a named host adapter.\n\n```html\n<div live="wss://example.test/events" live-target="latest"></div>\n```', 'live="${1:wss://example.test/events}" live-target="${2:latest}"'),
  e('live-target', 'Where live data goes', 'The state property that receives live messages.', 'live-target="${1:latest}"'),
  e('item-height', 'Row height (virtual lists)', 'Estimated row height in pixels for `v-virtual-for`.', 'item-height="${1:40}"'),
  e('overscan', 'Extra rows (virtual lists)', 'Rows rendered beyond the viewport by `v-virtual-for`.', 'overscan="${1:5}"'),
  e('animate:flip', 'FLIP reorder animation', 'Animates a `v-for` row to its new position when the list reorders.'),
  e('use:', 'DOM action', 'Runs an action on the element. It receives the DOM node and must return a cleanup function or `{ update, destroy }`.\n\n```html\n<input use:autofocus="{ select: true }">\n```', 'use:${1:action}="${2:{}}"'),
  e('transition:', 'Enter and exit animation', 'Runs one animation on both enter and exit. Built-in: `fade`, `slide` (`axis`), `scale`.\n\n```html\n<li transition:fade="{ duration: 150 }">…</li>\n```', 'transition:${1:fade}="{ duration: ${2:150} }"'),
  e('in:', 'Enter animation', 'Animation used when the element enters. Pair with `out:`.', 'in:${1:slide}="{ duration: ${2:200} }"'),
  e('out:', 'Exit animation', 'Animation used when the element leaves. Pair with `in:`.', 'out:${1:fade}="{ duration: ${2:100} }"'),
];

/** Shorthand attributes: `:prop` binds, `@event` listens. */
export const BIND_SHORTHANDS: Entry[] = [
  e(':key', 'Stable key', 'Identity of a list item. Use with `v-for` / `<for>`.', ':key="${1:item.id}"'),
  e(':class', 'Bind classes', 'Binds the class list to an expression (string, array or object).', ':class="${1:classes}"'),
  e(':style', 'Bind styles', 'Binds inline styles to an expression (string or object).', ':style="${1:styles}"'),
  e(':show', 'Toggle visibility', 'Original Teloce form of `v-show`.', ':show="${1:visible}"'),
  e(':model', 'Two-way binding', 'Original Teloce form of `v-model`.', ':model="${1:value}"'),
  e(':disabled', 'Bind disabled', 'Disables the control when the expression is truthy.', ':disabled="${1:busy}"'),
  e(':value', 'Bind value', 'Binds the `value` property.', ':value="${1:value}"'),
  e(':href', 'Bind link target', 'Binds the `href` attribute.', ':href="${1:url}"'),
  e(':src', 'Bind source', 'Binds the `src` attribute.', ':src="${1:url}"'),
  e(':checked', 'Bind checked', 'Binds the `checked` property of a checkbox or radio.', ':checked="${1:on}"'),
  e(':placeholder', 'Bind placeholder', 'Binds the `placeholder` attribute.', ':placeholder="${1:text}"'),
];

export const EVENTS: Entry[] = [
  ['click', 'Mouse click'], ['dblclick', 'Double click'], ['submit', 'Form submit'], ['input', 'Value input'],
  ['change', 'Value committed'], ['keydown', 'Key pressed down'], ['keyup', 'Key released'], ['keypress', 'Key pressed'],
  ['focus', 'Element focused'], ['blur', 'Element lost focus'], ['mouseenter', 'Pointer entered'], ['mouseleave', 'Pointer left'],
  ['mouseover', 'Pointer over'], ['mousedown', 'Mouse button down'], ['mouseup', 'Mouse button up'], ['scroll', 'Scrolled'],
  ['load', 'Loaded'], ['error', 'Failed to load'], ['step', 'Scrollytelling step changed'],
].map(([name, detail]) => e(`@${name}`, detail, `Handler for the \`${name}\` event: \`@${name}="handler"\`. Long form: \`v-on:${name}="handler"\`.\n\nModifiers: \`.prevent\`, \`.stop\`, \`.once\`, \`.self\`, \`.enter\`.`, `@${name}="\${1:handler}"`));

export const EVENT_MODIFIERS: Entry[] = [
  e('prevent', 'preventDefault()', 'Calls `event.preventDefault()` before the handler runs.'),
  e('stop', 'stopPropagation()', 'Calls `event.stopPropagation()` before the handler runs.'),
  e('once', 'Run once', 'Runs the handler at most once.'),
  e('self', 'Only on this element', 'Runs only when the event target is the element itself, not a child.'),
  e('enter', 'Enter key', 'For key events: runs only when the Enter key is pressed.'),
];

export const MODEL_MODIFIERS: Entry[] = [
  e('trim', 'Trim whitespace', 'Trims whitespace from the value written to state.'),
  e('number', 'Convert to number', 'Converts the value written to state to a number.'),
  e('lazy', 'Commit on change', 'Updates state on `change` instead of every keystroke.'),
];

/** Names accepted after `transition:` / `in:` / `out:`. */
export const TRANSITION_HELPERS: Entry[] = [
  e('fade', 'Fade', 'Fades the element in or out. Params: `{ duration, easing }`.'),
  e('slide', 'Slide', 'Slides the element. Params: `{ axis: \'x\' | \'y\', duration }`.'),
  e('scale', 'Scale', 'Scales the element in or out. Params: `{ duration, easing }`.'),
];

/** Tags with meaning to teloce-py (plus `slot`). */
export const TAGS: Entry[] = [
  e('if', 'Conditional block', 'Original Teloce conditional.\n\n```html\n<if condition="ready">…</if>\n```', 'if condition="${1:ready}">\n  $0\n</if>'),
  e('for', 'Loop block', 'Original Teloce loop.\n\n```html\n<for each="item in items" :key="item.id">…</for>\n```', 'for each="${1:item} in ${2:items}" :key="${1:item}.${3:id}">\n  $0\n</for>'),
  e('slot', 'Content slot', 'Where a parent\'s content is placed inside a component.', 'slot>$0</slot>'),
];

/** Keys of `export default { … }` in a component's script. */
export const SCRIPT_OPTIONS: Entry[] = [
  e('name', 'Component name', 'Name of the component.', "name: '${1:Component}',"),
  e('props', 'Inputs from the parent', 'Inputs owned by the parent. Do not mutate a prop in the child.\n\n```js\nprops: { title: { type: String, required: true } }\n```', 'props: {\n  ${1:title}: { type: ${2:String}, required: ${3:true} },\n},'),
  e('emits', 'Events this component emits', 'Declares the events the component raises with `$emit`.', "emits: ['${1:change}'],"),
  e('data', 'Reactive state', 'Returns the component\'s reactive state.', 'data() {\n  return {\n    ${1:value}: ${2:null},\n  };\n},'),
  e('computed', 'Derived values', 'Values derived from state; recomputed when their inputs change.', 'computed: {\n  ${1:total}() {\n    return $0;\n  },\n},'),
  e('watch', 'Watchers', 'Runs a function when a value changes.', 'watch: {\n  ${1:value}(next, previous) {\n    $0\n  },\n},'),
  e('methods', 'Methods', 'Functions available in the template and on `this`.', 'methods: {\n  ${1:save}() {\n    $0\n  },\n},'),
  e('components', 'Local components', 'Components used in this template.\n\n```js\nimport UserCard from \'./UserCard.vel\';\nexport default { components: { UserCard } };\n```', 'components: { ${1:Child} },'),
  e('transitions', 'Custom transitions', 'Registers custom transition helpers usable with `transition:`, `in:` and `out:`.', 'transitions: {\n  ${1:bounce}(node, { duration = 300 } = {}) {\n    $0\n  },\n},'),
  e('setup', 'Setup function', 'Runs before the component mounts; may be `async`.', 'setup() {\n  $0\n},'),
];

export const LIFECYCLE_HOOKS: Entry[] = [
  e('beforeCreate', 'Before created', 'Runs before the component instance is created.', 'beforeCreate() {\n  $0\n},'),
  e('created', 'After created', 'Runs after the instance is created, before mounting.', 'created() {\n  $0\n},'),
  e('beforeMount', 'Before mount', 'Runs just before the component is mounted.', 'beforeMount() {\n  $0\n},'),
  e('mounted', 'After mount', 'Runs after the component is mounted. A good place to fetch data.', 'mounted() {\n  $0\n},'),
  e('beforeUpdate', 'Before update', 'Runs before the component re-renders.', 'beforeUpdate() {\n  $0\n},'),
  e('updated', 'After update', 'Runs after the component re-rendered.', 'updated() {\n  $0\n},'),
  e('beforeUnmount', 'Before unmount', 'Runs just before the component is removed. Clean up timers and listeners here.', 'beforeUnmount() {\n  $0\n},'),
  e('unmounted', 'After unmount', 'Runs after the component is removed.', 'unmounted() {\n  $0\n},'),
  e('activated', 'Activated', 'Runs when a kept-alive component becomes active.', 'activated() {\n  $0\n},'),
  e('deactivated', 'Deactivated', 'Runs when a kept-alive component is deactivated.', 'deactivated() {\n  $0\n},'),
];

/** Names usable inside template expressions besides the component's own state. */
export const TEMPLATE_GLOBALS: Entry[] = [
  e('$event', 'Event object', 'The DOM or component event, inside an `@event` handler.'),
  e('$emit', 'Emit an event', "Raises a component event: `$emit('change', value)`."),
  e('$attrs', 'Fallthrough attributes', 'Attributes passed to the component that are not declared as props.'),
];

export const SFC_BLOCKS: Entry[] = [
  e('template', 'Markup', 'The component\'s markup.'),
  e('script', 'Behaviour', 'The component\'s JavaScript: `export default { … }`.'),
  e('style', 'Styles', 'Component CSS. Use `<style scoped>` so it only affects this component.'),
];
