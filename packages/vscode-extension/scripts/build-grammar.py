"""Builds syntaxes/teloce.tmLanguage.json (a TextMate grammar for teloce-py components).

Kept as a script so the regular expressions stay readable. Regenerate with:
    python scripts/build-grammar.py
"""
import json
import pathlib

NAME = r"[A-Za-z][\w:.-]*"
MOD = r"(?:\.[\w-]+)*"

def scope(name, **extra):
    return {"name": name, **extra}

# --- pieces of an attribute name -------------------------------------------------
attr_name_parts = {
    "patterns": [
        # (Anchors like ^ and $ refer to the whole line inside capture patterns,
        # so these use lookarounds instead.)
        {"match": r"\.[\w-]+", "name": "constant.other.modifier.teloce"},
        {"match": r"(?<![\w-])(?:v-[\w-]+|transition|in|out|use|animate)(?![\w-])", "name": "entity.other.attribute-name.directive.teloce"},
        {"match": r"(?<![\w-])[@:#](?=[\w-])", "name": "punctuation.definition.attribute-shorthand.teloce"},
        {"match": r"(?<=[@:#])[\w-]+", "name": "variable.parameter.directive-argument.teloce"},
        {"match": r"(?<=[\w-]):(?=[\w-])", "name": "punctuation.separator.directive-argument.teloce"},
        {"match": r"(?<=:)[\w-]+", "name": "variable.parameter.directive-argument.teloce"},
    ]
}

DIRECTIVE = r"(?:v-[\w-]+(?::[\w-]+)?|[:@#][\w-]+|(?:transition|in|out|use|animate):[\w-]+)" + MOD
EVENT = r"(?:@[\w-]+|v-on:[\w-]+)" + MOD

def valued(name_regex, include, tag_name, content_name="meta.embedded.expression.teloce source.js", extra=None):
    return {
        "begin": r"(%s)\s*(=)\s*([\"'])" % name_regex,
        "beginCaptures": {
            "1": attr_name_parts,
            "2": {"name": "punctuation.separator.key-value.html"},
            "3": {"name": "punctuation.definition.string.begin.html"},
        },
        "end": r"\3",
        "endCaptures": {"0": {"name": "punctuation.definition.string.end.html"}},
        "name": tag_name,
        "contentName": content_name,
        "patterns": (extra or []) + include,
    }

JS_EXPR = [{"include": "source.js#expression"}]
JS_STMT = [{"include": "source.js"}]

repository = {
    "comment": {
        "begin": r"<!--", "end": r"-->",
        "name": "comment.block.html",
        "beginCaptures": {"0": {"name": "punctuation.definition.comment.html"}},
        "endCaptures": {"0": {"name": "punctuation.definition.comment.html"}},
    },
    "entity": {
        "match": r"&(?:#[0-9]+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);",
        "name": "constant.character.entity.html",
    },
    "mustache": {
        "begin": r"\{\{", "end": r"\}\}",
        "name": "meta.interpolation.teloce",
        "contentName": "meta.embedded.expression.teloce source.js",
        "beginCaptures": {"0": {"name": "punctuation.definition.interpolation.begin.teloce"}},
        "endCaptures": {"0": {"name": "punctuation.definition.interpolation.end.teloce"}},
        "patterns": [
            {   # {{ value | filter }}  (teloce-py filters)
                "match": r"(?<!\|)(\|)(?!\|)\s*([A-Za-z_$][\w$]*)",
                "captures": {
                    "1": {"name": "keyword.operator.filter.pipe.teloce"},
                    "2": {"name": "support.function.filter.teloce"},
                },
            },
            *JS_EXPR,
        ],
    },
    "string-plain": {
        "patterns": [
            {"begin": r'"', "end": r'"', "name": "string.quoted.double.html",
             "beginCaptures": {"0": {"name": "punctuation.definition.string.begin.html"}},
             "endCaptures": {"0": {"name": "punctuation.definition.string.end.html"}},
             "patterns": [{"include": "#entity"}]},
            {"begin": r"'", "end": r"'", "name": "string.quoted.single.html",
             "beginCaptures": {"0": {"name": "punctuation.definition.string.begin.html"}},
             "endCaptures": {"0": {"name": "punctuation.definition.string.end.html"}},
             "patterns": [{"include": "#entity"}]},
        ]
    },
    "attributes": {
        "patterns": [
            # v-for="item in items"   <for each="item in items">
            valued(r"v-for|each", JS_EXPR, "meta.attribute.loop.teloce",
                   extra=[{"match": r"\b(in|of)\b(?=\s)", "name": "keyword.operator.loop.teloce"}]),
            # <if condition="...">
            valued(r"condition", JS_EXPR, "meta.attribute.condition.teloce"),
            # @click="handler()"   v-on:click="..."   (statements allowed)
            valued(EVENT, JS_STMT, "meta.attribute.event.teloce"),
            # :prop="expr"  v-if="expr"  v-model.trim="x"  transition:fade="{...}"  use:action="..."
            valued(DIRECTIVE, JS_EXPR, "meta.attribute.directive.teloce"),
            # directives without a value: v-else, v-scrolly, animate:flip
            {"match": r"(?<![\w-])(%s)(?![\w-])" % DIRECTIVE, "captures": {"1": attr_name_parts}, "name": "meta.attribute.directive.teloce"},
            # poll / live / virtual-list helpers
            {"match": r"(?<![\w-])(poll-target|live-target|poll|live|interval|item-height|overscan)(?![\w-])", "name": "entity.other.attribute-name.teloce.special"},
            # plain attributes
            {"match": r"[^\s=\"'<>/]+", "name": "entity.other.attribute-name.html"},
            {"match": r"=", "name": "punctuation.separator.key-value.html"},
            {"include": "#string-plain"},
        ]
    },
    "tag-name": {
        "patterns": [
            {"match": r"(?<![\w.:-])(?:if|for|else)(?![\w.:-])", "name": "entity.name.tag.control.teloce"},
            {"match": r"(?<![\w.:-])slot(?![\w.:-])", "name": "entity.name.tag.slot.teloce"},
            {"match": r"(?<![\w.:-])[A-Z][\w.-]*", "name": "entity.name.tag.component.teloce"},
            {"match": r"[\w:.-]+", "name": "entity.name.tag.html"},
        ]
    },
    "template-content": {
        "patterns": [
            {"include": "#comment"},
            {"include": "#mustache"},
            {
                "begin": r"(<)(%s)" % NAME,
                "beginCaptures": {"1": {"name": "punctuation.definition.tag.begin.html"}, "2": {"patterns": [{"include": "#tag-name"}]}},
                "end": r"(/?>)",
                "endCaptures": {"1": {"name": "punctuation.definition.tag.end.html"}},
                "name": "meta.tag.teloce",
                "patterns": [{"include": "#attributes"}],
            },
            {
                "match": r"(</)(%s)\s*(>)" % NAME,
                "captures": {
                    "1": {"name": "punctuation.definition.tag.begin.html"},
                    "2": {"patterns": [{"include": "#tag-name"}]},
                    "3": {"name": "punctuation.definition.tag.end.html"},
                },
                "name": "meta.tag.teloce",
            },
            {"include": "#entity"},
        ]
    },
}

def block(tag, scope_name, lookahead=None, content=None, content_name=None):
    """A top-level <template> / <script> / <style> block."""
    begin = r"(<)(%s)\b" % tag
    if lookahead:
        begin += lookahead
    return {
        "begin": begin,
        "beginCaptures": {"1": {"name": "punctuation.definition.tag.begin.html"}, "2": {"name": "entity.name.tag.block.%s.teloce" % tag}},
        "end": r"(</)(%s)\s*(>)" % tag,
        "endCaptures": {
            "1": {"name": "punctuation.definition.tag.begin.html"},
            "2": {"name": "entity.name.tag.block.%s.teloce" % tag},
            "3": {"name": "punctuation.definition.tag.end.html"},
        },
        "name": scope_name,
        "patterns": [
            {   # the rest of the opening tag: attributes, up to `>`
                "begin": r"\G", "end": r"(>)",
                "endCaptures": {"1": {"name": "punctuation.definition.tag.end.html"}},
                "name": "meta.tag.block.teloce",
                "patterns": [{"include": "#attributes"}],
            },
            {   # the content
                "begin": r"(?<=>)", "end": r"(?=</%s\s*>)" % tag,
                **({"contentName": content_name} if content_name else {}),
                "patterns": content,
            },
        ],
    }

LANG = r"(?=[^>]*\blang\s*=\s*[\"']?%s[\"'\s>])"
grammar = {
    "$schema": "https://raw.githubusercontent.com/martinring/tmlanguage/master/tmlanguage.json",
    "name": "Teloce",
    "scopeName": "source.teloce",
    "patterns": [
        {"include": "#comment"},
        block("template", "meta.block.template.teloce", content=[{"include": "#template-content"}]),
        block("script", "meta.block.script.teloce", LANG % r"(?:ts|tsx|typescript)", [{"include": "source.ts"}], "meta.embedded.block.typescript source.ts"),
        block("script", "meta.block.script.teloce", None, [{"include": "source.js"}], "meta.embedded.block.javascript source.js"),
        block("style", "meta.block.style.teloce", LANG % r"scss", [{"include": "source.css.scss"}], "meta.embedded.block.scss source.css.scss"),
        block("style", "meta.block.style.teloce", LANG % r"less", [{"include": "source.css.less"}], "meta.embedded.block.less source.css.less"),
        block("style", "meta.block.style.teloce", None, [{"include": "source.css"}], "meta.embedded.block.css source.css"),
        # markup outside the usual blocks (e.g. an .html component with loose elements)
        {"include": "#template-content"},
    ],
    "repository": repository,
}

out = pathlib.Path(__file__).resolve().parent.parent / "syntaxes" / "teloce.tmLanguage.json"
out.write_text(json.dumps(grammar, indent=2) + "\n")
print("wrote", out, len(out.read_text()), "bytes")
