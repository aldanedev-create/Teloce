# Teloce for VS Code

Editor support for **[teloce-py](https://github.com/Flaxon-labs/teloce-py)** components: `.vel` files and
component-style `.html` files.

The extension is a thin layer on teloce-py itself: diagnostics come from its compiler, and the commands launch its CLI.
So the editor says what `teloce build` would say.

## Requirements

- Python with teloce-py installed: `pip install teloce-py`
- The extension finds Python in this order: the `teloce.python.path` setting, the interpreter selected in the
  Python extension (venv aware), then `python3` / `python`.
- If teloce-py is not installed you get one clear message (with a copy-the-command button). Highlighting, completion,
  hover, snippets and lint checks keep working without it.

## Features

**Syntax highlighting**: tags (HTML, components, `<if>` / `<for>` / `<slot>`), directives (`v-if`, `v-for`, `v-model`,
`@click.prevent`, `:class`, `transition:fade`, `use:action`, ...), `{{ interpolation | filter }}` with real JavaScript
inside, `<script>` as JavaScript (TypeScript for `lang="ts"`), `<style>` as CSS (SCSS / Less for `lang`).

**Diagnostics** from the teloce-py compiler, on as-you-type text (nothing is written to disk), mapped to the right
place even though teloce-py reports positions relative to the script / style block or not at all
(e.g. *Missing closing tag `</p>`* is underlined on the unclosed `<p`). Also the checks from `teloce lint`
(loops without a key, empty `{{ }}`, empty template), including in `.html` files.

**Completion and hover**
- **Teloce-specific:** directives, event and `v-model` modifiers, transition helpers, teloce-py's 37 built-in filters
  (generated from the compiler), component options and lifecycle hooks, and **your component's own data, computed
  values, methods and props** inside `{{ }}` and directive values.
- **Regular HTML and CSS** in `.vel` files: standard tag, attribute and value completion and hover inside `<template>`
  and CSS completion inside `<style>`, provided by VS Code's own HTML and CSS services.
- **Emmet** works in `.vel` files (`ul>li*3` + Tab).
- **Auto-closing tags** in `.vel` files: typing `<div>` adds `</div>`, and typing `</` completes the open tag's name.

**Language server** (a small Python program, `python/teloce_ls.py`, standard library only; runs with your project's
Python so it works in a virtual environment, and does not need teloce-py):
- **Go to definition** from `<UserCard>` (or `<user-card>`), from `import UserCard from './UserCard.vel'`, or from the
  imported name, to that file.
- **Hover** a component tag to see that component's props (type, required, default) and events.
- **Completion**: imported components after `<`, and inside `<UserCard ` its props (`:title`, required ones first)
  and events (`@change`), skipping the ones already on the tag.
- **Checks teloce-py's compiler does not make**: an import of a component file that does not exist (error), and
  required props that were not passed (warning; skipped when you use `v-bind="..."`).
- It reads components you have open (unsaved edits count), so the checks follow what you type.
- Turn it off with `teloce.server.enable`. It does not provide JavaScript/TypeScript completion.

**Snippets** (`vel`, `vif`, `vfor`, `vmodel`, `transition`, `poll`, `live`, `props`, `computed`, ...) and a JSON schema
for `teloce.config.json`.

**Commands** (Command Palette, "Teloce: ..."): Start Dev Server, Build, Build for Release, Watch, Lint Project (and
Strict), Typecheck, Doctor, **Open Debug Dashboard** (runs `teloce debug`), and Check File. They run in a "Teloce"
terminal in the folder that holds `teloce.config.json`. A status bar item shows the teloce-py version, or what is
missing.

## `.html` components

teloce-py can compile `.html` components. The extension treats an `.html` file as a component only if it has a
top-level `<template>` or a `<script lang="ts">` and is **not** a full page (`<!doctype>`, `<html>`, `<body>`), so
Flask / Django page templates are never touched.

Component `.html` files **stay in VS Code's HTML mode**, so you keep everything VS Code already gives HTML (tag and
attribute completion, Emmet, auto-closing tags, embedded CSS and JavaScript support), and the extension adds Teloce
completion, hover, lint checks and teloce-py compiler diagnostics on top.

Optional: if you want the Teloce syntax highlighting on an `.html` component (directive and `{{ }}` colouring), switch
it to Teloce mode with **Change Language Mode > Teloce**, or turn on `teloce.suggestLanguageMode` to be offered
the switch (*Switch*, or *Always for this folder*, which saves a `files.associations` entry). In Teloce mode the HTML
features come from the forwarding described above.

## Settings

| Setting | Default | |
|---|---|---|
| `teloce.validate.enable` | `true` | Check files with teloce-py as you type |
| `teloce.diagnostics.level` | `warning` | Lowest severity shown (`error`, `warning`, `info`, `hint`) |
| `teloce.diagnostics.lint` | `true` | Also run `teloce lint` checks |
| `teloce.completion.enable` | `true` | Completion |
| `teloce.python.path` | | Python with teloce-py (e.g. `.venv/bin/python`) |
| `teloce.server.enable` | `true` | Run the language server |
| `teloce.cli.command` | | Override, e.g. `uv run teloce` |
| `teloce.debugger.host` / `port` | `localhost` / `9000` | For `teloce debug` |
| `teloce.suggestLanguageMode` | `false` | Offer Teloce mode for component `.html` (opt-in) |
| `teloce.autoClosingTags` | `true` | Close tags as you type in `.vel` files |
| `teloce.completion.html` | `true` | HTML and CSS completion and hover in `.vel` files |

## Not included

No type checker (use `teloce typecheck`), no embedded debugger (use **Open Debug Dashboard**), no formatter
(teloce-py has none), and no JavaScript / TypeScript intellisense inside `.vel` `<script>` blocks (it works in `.html`
components, which stay in HTML mode).

## Development

```bash
pnpm install
pnpm test            # unit tests (uses the real teloce-py compiler when installed)
pnpm run generate    # after upgrading teloce-py: refresh the filter list and rebuild the grammar
pnpm test:release    # build + tests + run the built bundle against real teloce-py
pnpm run package     # build the .vsix
```

`src/diagnostics/locations.ts` documents how teloce-py's diagnostic positions are interpreted.
