# Changelog

## 0.2.0

Refocused on teloce-py.

- New syntax highlighting: directives, modifiers, filters, `{{ }}` and attribute expressions as JavaScript,
  `<script>` JS/TS and `<style>` CSS/SCSS/Less embedded.
- Diagnostics now come from the teloce-py compiler (via the Python in your project), with positions mapped
  correctly, plus the `teloce lint` checks. Works for component `.html` too.
- Completion and hover built from teloce-py's directives and its real filter list, including your component's own
  data, computed values, methods and props.
- Commands that run the teloce CLI; **Open Debug Dashboard** runs `teloce debug`. Status bar item.
- Snippets and a `teloce.config.json` schema.
- Regular HTML and CSS completion and hover in `.vel` files (forwarded to VS Code's own services), Emmet, and
  auto-closing tags (`<div>` adds `</div>`, `</` completes the name).
- Component `.html` files stay in VS Code's HTML mode (keeping all its features) and get Teloce completion, hover and
  diagnostics on top. Switching them to Teloce mode is opt-in (`teloce.suggestLanguageMode`).
- Removed: the TypeScript checker (use `teloce typecheck`), the embedded debugger, the formatter and the dependency on
  the JavaScript `@teloce/language-service`. The bundle is ~76 KB (was ~9.5 MB).
