#!/usr/bin/env python3
"""Teloce language server: small, standard library only.

Runs with the project's own Python (so it works in a virtual environment) and
does not need teloce-py to be installed. It answers questions that need other
files in your project, which the editor-side features cannot:

  * go to definition   <UserCard> / import UserCard from './UserCard.vel'
  * hover              a component tag shows that component's props and events
  * completion         imported components as tags, and a component's props
                       (:title) and events (@change) as attributes
  * diagnostics        an import of a component file that does not exist, and
                       required props that were not passed

Compiler diagnostics, lint, directive/filter completion and the rest stay in
the extension. Speaks LSP over stdio.
"""
import bisect
import json
import os
import re
import sys
import urllib.parse
from pathlib import Path

SOURCE = "teloce-ls"
COMPONENT_EXTENSIONS = (".vel", ".html", ".teloce")

# --------------------------------------------------------------------------
# LSP transport
# --------------------------------------------------------------------------


def read_message(stream):
    """Next JSON-RPC message from a binary stream, or None at end of input."""
    length = None
    while True:
        line = stream.readline()
        if not line:
            return None
        line = line.strip()
        if not line:
            break
        if line.lower().startswith(b"content-length:"):
            length = int(line.split(b":", 1)[1])
    if length is None:
        return None
    body = stream.read(length)
    if len(body) < length:
        return None
    return json.loads(body.decode("utf-8"))


def write_message(stream, payload):
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    stream.write(b"Content-Length: %d\r\n\r\n" % len(body))
    stream.write(body)
    stream.flush()


# --------------------------------------------------------------------------
# Text: LSP positions count UTF-16 code units
# --------------------------------------------------------------------------


def utf16_len(text):
    return sum(2 if ord(c) > 0xFFFF else 1 for c in text)


class Document:
    def __init__(self, uri, text, language_id):
        self.uri = uri
        self.language_id = language_id
        self.set_text(text)

    def set_text(self, text):
        self.text = text
        self.starts = [0] + [i + 1 for i, c in enumerate(text) if c == "\n"]

    def to_position(self, offset):
        offset = max(0, min(offset, len(self.text)))
        line = bisect.bisect_right(self.starts, offset) - 1
        return {"line": line, "character": utf16_len(self.text[self.starts[line]:offset])}

    def to_offset(self, position):
        line = min(max(position["line"], 0), len(self.starts) - 1)
        start = self.starts[line]
        end = self.starts[line + 1] - 1 if line + 1 < len(self.starts) else len(self.text)
        units = 0
        offset = start
        while offset < end and units < position["character"]:
            units += 2 if ord(self.text[offset]) > 0xFFFF else 1
            offset += 1
        return offset

    def range(self, start, end):
        return {"start": self.to_position(start), "end": self.to_position(end)}


def uri_to_path(uri):
    parsed = urllib.parse.urlparse(uri)
    path = urllib.parse.unquote(parsed.path)
    if re.match(r"^/[A-Za-z]:", path):
        path = path[1:]
    return path


def path_to_uri(path):
    return Path(path).resolve().as_uri()


# --------------------------------------------------------------------------
# Reading a component file: blocks, tags, script
# --------------------------------------------------------------------------


class Block:
    def __init__(self, tag, tag_start, attrs, content_start, content_end):
        self.tag = tag
        self.tag_start = tag_start
        self.attrs = attrs
        self.content_start = content_start
        self.content_end = content_end


def find_tag_end(text, start):
    """Index of the > that closes a tag, ignoring > inside quotes; -1 if none."""
    quote = None
    for i in range(start, len(text)):
        ch = text[i]
        if quote:
            if ch == quote:
                quote = None
        elif ch in "\"'":
            quote = ch
        elif ch == ">":
            return i
    return -1


def scan_blocks(text):
    """Top-level <template>, <script> and <style> blocks."""
    blocks = []
    i = 0
    while i < len(text):
        lt = text.find("<", i)
        if lt == -1:
            break
        if text.startswith("<!--", lt):
            end = text.find("-->", lt + 4)
            i = len(text) if end == -1 else end + 3
            continue
        m = re.match(r"<(script|template|style)(?=[\s>/])", text[lt:lt + 12], re.I)
        if not m:
            i = lt + 1
            continue
        tag = m.group(1).lower()
        open_end = find_tag_end(text, lt + len(m.group(0)))
        if open_end == -1:
            break
        attrs = text[lt + len(m.group(0)):open_end]
        content_start = open_end + 1
        if attrs.rstrip().endswith("/"):
            blocks.append(Block(tag, lt, attrs, content_start, content_start))
            i = content_start
            continue
        if tag == "template":
            close = find_template_end(text, content_start)
        else:
            m2 = re.compile(r"</%s" % tag, re.I).search(text, content_start)
            close = m2.start() if m2 else -1
        if close == -1:
            blocks.append(Block(tag, lt, attrs, content_start, len(text)))
            break
        blocks.append(Block(tag, lt, attrs, content_start, close))
        gt = text.find(">", close)
        i = len(text) if gt == -1 else gt + 1
    return blocks


def find_template_end(text, start):
    depth = 1
    for m in re.finditer(r"<(/?)template(?=[\s>/])", text[start:], re.I):
        if m.group(1):
            depth -= 1
            if depth == 0:
                return start + m.start()
        else:
            end = find_tag_end(text, start + m.end())
            if not (end != -1 and text[end - 1] == "/"):
                depth += 1
    return -1


def is_component(text, language_id):
    """.vel is always a component; .html only if it is component-style, not a page."""
    if language_id == "teloce":
        return True
    blocks = scan_blocks(text)
    outside = []
    cursor = 0
    for b in blocks:
        outside.append(text[cursor:b.content_start])
        cursor = b.content_end
    outside.append(text[cursor:])
    if re.search(r"<!doctype|<html[\s>]|<head[\s>]|<body[\s>]", "".join(outside), re.I):
        return False
    if any(b.tag == "template" for b in blocks):
        return True
    return any(
        b.tag == "script" and re.search(r"""\blang\s*=\s*["']?(?:ts|tsx|typescript)\b""", b.attrs, re.I)
        for b in blocks
    )


VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}


def scan_tags(text, start, end):
    """Open and self-closing tags in text[start:end]: name span, end, attribute names."""
    tags = []
    i = start
    while i < end:
        lt = text.find("<", i, end)
        if lt == -1:
            break
        mustache = text.find("{{", i, lt)
        if mustache != -1:
            close = text.find("}}", mustache + 2)
            if close == -1:
                break
            i = close + 2
            continue
        if text.startswith("<!--", lt):
            e = text.find("-->", lt + 4)
            i = end if e == -1 else e + 3
            continue
        m = re.match(r"<(/?)([A-Za-z][\w:.-]*)", text[lt:lt + 100])
        if not m:
            i = lt + 1
            continue
        gt = find_tag_end(text, lt + len(m.group(0)))
        if gt == -1 or gt > end:
            break
        if not m.group(1):
            name = m.group(2)
            attr_text = text[lt + len(m.group(0)):gt]
            tags.append({
                "name": name,
                "name_start": lt + 1,
                "name_end": lt + 1 + len(name),
                "end": gt + 1,
                "self_closing": text[gt - 1] == "/" or name.lower() in VOID,
                "attrs": attr_names(attr_text),
                "raw_attrs": attr_text,
            })
        i = gt + 1
    return tags


def attr_names(attr_text):
    return [m.group(1) for m in re.finditer(r"""(?:^|\s)([^\s="'<>/=]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?""", attr_text)]


def skip_literal(text, i):
    """Index just past a string / comment starting at i, or i if there is none."""
    ch = text[i]
    if ch == "/" and text[i + 1:i + 2] == "/":
        nl = text.find("\n", i)
        return len(text) if nl == -1 else nl
    if ch == "/" and text[i + 1:i + 2] == "*":
        e = text.find("*/", i + 2)
        return len(text) if e == -1 else e + 2
    if ch in "\"'`":
        j = i + 1
        while j < len(text):
            if text[j] == "\\":
                j += 2
                continue
            if text[j] == ch:
                return j + 1
            j += 1
        return len(text)
    return i


def match_bracket(text, open_index):
    pairs = {"{": "}", "[": "]", "(": ")"}
    depth = 0
    i = open_index
    while i < len(text):
        nxt = skip_literal(text, i)
        if nxt != i:
            i = nxt
            continue
        if text[i] in pairs:
            depth += 1
        elif text[i] in pairs.values():
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return -1


def split_top_level(text, open_index, close_index):
    """(start, end) spans of the comma-separated items directly inside a bracket pair."""
    spans = []
    start = open_index + 1
    i = start
    while i < close_index:
        nxt = skip_literal(text, i)
        if nxt != i:
            i = nxt
            continue
        if text[i] in "{[(":
            close = match_bracket(text, i)
            i = (close if close != -1 else close_index) + 1
            continue
        if text[i] == ",":
            spans.append((start, i))
            start = i + 1
        i += 1
    if text[start:close_index].strip():
        spans.append((start, close_index))
    return spans


def object_after(text, key):
    """(open, close) of the `{ }` or `[ ]` that follows `key:` in the component options."""
    m = re.search(r"\b%s\s*:\s*([\{\[])" % key, text)
    if not m:
        return None
    open_index = m.end() - 1
    close = match_bracket(text, open_index)
    return (open_index, close if close != -1 else len(text))


def item_key(item_text):
    m = re.match(r"""\s*(?:async\s+)?(?:(["'])(.+?)\1|([A-Za-z_$][\w$-]*))""", item_text)
    if not m:
        return None
    return m.group(2) or m.group(3)


# --------------------------------------------------------------------------
# Components: imports, and what a component file declares
# --------------------------------------------------------------------------

IMPORT_RE = re.compile(r"""import\s+([A-Za-z_$][\w$]*)\s+from\s+(["'])([^"'\n]+)\2""")


def script_of(text):
    for b in scan_blocks(text):
        if b.tag == "script":
            return b
    return None


def read_imports(text, base_dir):
    """Component imports in the script: identifier, path span, resolved file."""
    script = script_of(text)
    if not script:
        return []
    body = text[script.content_start:script.content_end]
    found = []
    for m in IMPORT_RE.finditer(body):
        spec = m.group(3)
        if not spec.startswith(".") or not spec.lower().endswith(COMPONENT_EXTENSIONS):
            continue
        start = script.content_start + m.start(3)
        found.append({
            "name": m.group(1),
            "spec": spec,
            "start": start,
            "end": start + len(spec),
            "path": os.path.normpath(os.path.join(base_dir, spec)),
        })
    return found


def read_registered(text):
    """components: { UserCard, 'user-list': UserList } as {key: identifier}."""
    script = script_of(text)
    if not script:
        return {}
    body = text[script.content_start:script.content_end]
    span = object_after(body, "components")
    if not span:
        return {}
    out = {}
    for s, e in split_top_level(body, span[0], span[1]):
        item = body[s:e]
        key = item_key(item)
        if not key:
            continue
        m = re.search(r":\s*([A-Za-z_$][\w$]*)\s*$", item)
        out[key] = m.group(1) if m else key
    return out


def normalize(name):
    return re.sub(r"[-_]", "", name).lower()


def read_component_file(text):
    """What a component declares: its props and the events it emits."""
    script = script_of(text)
    result = {"props": [], "emits": []}
    if not script:
        return result
    body = text[script.content_start:script.content_end]

    span = object_after(body, "props")
    if span:
        opener = body[span[0]]
        if opener == "[":
            result["props"] = [
                {"name": m.group(2), "type": None, "required": False, "default": None}
                for m in re.finditer(r"""(["'])([\w$-]+)\1""", body[span[0]:span[1]])
            ]
        else:
            for s, e in split_top_level(body, span[0], span[1]):
                item = body[s:e]
                key = item_key(item)
                if not key:
                    continue
                value = item.split(":", 1)[1].strip() if ":" in item else ""
                result["props"].append(describe_prop(key, value))

    span = object_after(body, "emits")
    if span:
        if body[span[0]] == "[":
            result["emits"] = [m.group(2) for m in re.finditer(r"""(["'])([\w:$-]+)\1""", body[span[0]:span[1]])]
        else:
            result["emits"] = [k for k in (item_key(body[s:e]) for s, e in split_top_level(body, span[0], span[1])) if k]
    return result


def describe_prop(name, value):
    prop = {"name": name, "type": None, "required": False, "default": None}
    if value.startswith("{"):
        tm = re.search(r"\btype\s*:\s*(\[[^\]]*\]|[\w$.]+)", value)
        prop["type"] = tm.group(1).strip() if tm else None
        prop["required"] = bool(re.search(r"\brequired\s*:\s*true\b", value))
        dm = re.search(r"\bdefault\s*:\s*([^,}\n]+)", value)
        prop["default"] = dm.group(1).strip() if dm else None
    elif value:
        prop["type"] = value.strip()
    return prop


# --------------------------------------------------------------------------
# The server
# --------------------------------------------------------------------------


class Server:
    def __init__(self, out):
        self.out = out
        self.docs = {}
        self.shutdown_requested = False
        self.cache = {}

    # -- files -----------------------------------------------------------

    def file_text(self, path):
        """Text of a component file: the open editor's version, else the disk's."""
        for doc in self.docs.values():
            if os.path.normcase(uri_to_path(doc.uri)) == os.path.normcase(os.path.abspath(path)):
                return doc.text
        try:
            mtime = os.path.getmtime(path)
        except OSError:
            return None
        cached = self.cache.get(path)
        if cached and cached[0] == mtime:
            return cached[1]
        try:
            with open(path, encoding="utf-8") as handle:
                text = handle.read()
        except (OSError, UnicodeDecodeError):
            return None
        self.cache[path] = (mtime, text)
        return text

    def resolve(self, doc):
        """Everything needed to understand component tags in this document."""
        base = os.path.dirname(uri_to_path(doc.uri))
        imports = read_imports(doc.text, base)
        registered = read_registered(doc.text)
        by_ident = {i["name"]: i for i in imports}
        names = {}  # normalized tag name -> (display name, import)
        for imp in imports:
            names.setdefault(normalize(imp["name"]), (imp["name"], imp))
        for key, ident in registered.items():
            if ident in by_ident:
                names[normalize(key)] = (key, by_ident[ident])
        return {"imports": imports, "names": names}

    def component_for_tag(self, ctx, tag_name):
        hit = ctx["names"].get(normalize(tag_name))
        return hit[1] if hit else None

    def template_block(self, doc):
        for b in scan_blocks(doc.text):
            if b.tag == "template":
                return b
        return None

    # -- messages --------------------------------------------------------

    def send(self, payload):
        write_message(self.out, payload)

    def respond(self, request_id, result=None, error=None):
        message = {"jsonrpc": "2.0", "id": request_id}
        if error is not None:
            message["error"] = error
        else:
            message["result"] = result
        self.send(message)

    def handle(self, message):
        method = message.get("method")
        request_id = message.get("id")
        params = message.get("params") or {}
        is_request = "id" in message and method is not None

        handler = getattr(self, "on_" + (method or "").replace("/", "_").replace("$", "_"), None)
        if handler is None:
            if is_request:
                self.respond(request_id, error={"code": -32601, "message": "Method not found: %s" % method})
            return
        try:
            result = handler(params)
        except Exception as exc:  # never let one bad request kill the server
            sys.stderr.write("[teloce-ls] %s failed: %r\n" % (method, exc))
            if is_request:
                self.respond(request_id, error={"code": -32603, "message": str(exc)})
            return
        if is_request:
            self.respond(request_id, result)

    # -- lifecycle -------------------------------------------------------

    def on_initialize(self, params):
        return {
            "capabilities": {
                "textDocumentSync": {"openClose": True, "change": 1},
                "definitionProvider": True,
                "hoverProvider": True,
                "completionProvider": {"triggerCharacters": ["<", " ", ":", "@"]},
            },
            "serverInfo": {"name": "teloce-ls", "version": "0.1.0"},
        }

    def on_initialized(self, params):
        return None

    def on_shutdown(self, params):
        self.shutdown_requested = True
        return None

    def on_exit(self, params):
        sys.exit(0 if self.shutdown_requested else 1)

    # -- document sync ---------------------------------------------------

    def on_textDocument_didOpen(self, params):
        item = params["textDocument"]
        self.docs[item["uri"]] = Document(item["uri"], item["text"], item.get("languageId", ""))
        self.publish_all()

    def on_textDocument_didChange(self, params):
        doc = self.docs.get(params["textDocument"]["uri"])
        if doc and params.get("contentChanges"):
            doc.set_text(params["contentChanges"][-1]["text"])
            self.publish_all()

    def on_textDocument_didClose(self, params):
        uri = params["textDocument"]["uri"]
        self.docs.pop(uri, None)
        self.send({"jsonrpc": "2.0", "method": "textDocument/publishDiagnostics", "params": {"uri": uri, "diagnostics": []}})

    # -- features --------------------------------------------------------

    def component_doc(self, params):
        doc = self.docs.get(params["textDocument"]["uri"])
        return doc if doc and is_component(doc.text, doc.language_id) else None

    def on_textDocument_definition(self, params):
        doc = self.component_doc(params)
        if not doc:
            return None
        offset = doc.to_offset(params["position"])
        ctx = self.resolve(doc)
        target = None

        for imp in ctx["imports"]:  # on an import path
            if imp["start"] <= offset <= imp["end"]:
                target = imp
        template = self.template_block(doc)
        if not target and template:  # on a tag name
            for tag in scan_tags(doc.text, template.content_start, template.content_end):
                if tag["name_start"] <= offset <= tag["name_end"]:
                    target = self.component_for_tag(ctx, tag["name"])
        if not target:  # on a name in the script (import identifier / components: { X })
            word = word_at(doc.text, offset)
            target = next((i for i in ctx["imports"] if i["name"] == word), None)

        if not target or self.file_text(target["path"]) is None:
            return None
        zero = {"line": 0, "character": 0}
        return {"uri": path_to_uri(target["path"]), "range": {"start": zero, "end": zero}}

    def on_textDocument_hover(self, params):
        doc = self.component_doc(params)
        template = doc and self.template_block(doc)
        if not template:
            return None
        offset = doc.to_offset(params["position"])
        ctx = self.resolve(doc)
        for tag in scan_tags(doc.text, template.content_start, template.content_end):
            if tag["name_start"] <= offset <= tag["name_end"]:
                imp = self.component_for_tag(ctx, tag["name"])
                if not imp:
                    return None
                text = self.file_text(imp["path"])
                if text is None:
                    return None
                return {
                    "contents": {"kind": "markdown", "value": describe_component(tag["name"], imp, read_component_file(text))},
                    "range": doc.range(tag["name_start"], tag["name_end"]),
                }
        return None

    def on_textDocument_completion(self, params):
        doc = self.component_doc(params)
        template = doc and self.template_block(doc)
        if not template:
            return None
        offset = doc.to_offset(params["position"])
        if not (template.content_start <= offset <= template.content_end):
            return None
        where = tag_context(doc.text, template, offset)
        if not where:
            return None
        ctx = self.resolve(doc)
        replace = doc.range(where["start"], offset)
        items = []

        if where["kind"] == "tag-name":
            seen = set()
            for _key, (display, imp) in ctx["names"].items():
                if display in seen or not display.lower().startswith(where["prefix"].lower()):
                    continue
                seen.add(display)
                items.append({
                    "label": display, "kind": 7, "detail": "component",
                    "documentation": os.path.basename(imp["path"]),
                    "textEdit": {"range": replace, "newText": display},
                })
            return {"isIncomplete": False, "items": items}

        imp = self.component_for_tag(ctx, where["tag"])
        text = imp and self.file_text(imp["path"])
        if text is None:
            return None
        declared = read_component_file(text)
        present = {normalize(re.sub(r"^(?:v-bind:|v-on:|:|@)", "", a).split(".")[0]) for a in where["present"]}
        prefix = where["prefix"]
        typed = prefix.lstrip(":@")  # what was typed after the :/@ sigil
        wants_props = not prefix.startswith("@")
        wants_events = not prefix.startswith(":")

        for prop in declared["props"] if wants_props else []:
            if normalize(prop["name"]) in present or not prop["name"].lower().startswith(typed.lower()):
                continue
            items.append({
                "label": ":" + prop["name"], "kind": 10,
                "detail": prop_summary(prop),
                "sortText": ("0" if prop["required"] else "1") + prop["name"],
                "insertTextFormat": 2,
                "textEdit": {"range": replace, "newText": ':%s="$1"' % prop["name"]},
            })
        for event in declared["emits"] if wants_events else []:
            if normalize(event) in present or not event.lower().startswith(typed.lower()):
                continue
            items.append({
                "label": "@" + event, "kind": 23, "detail": "event",
                "sortText": "2" + event, "insertTextFormat": 2,
                "textEdit": {"range": replace, "newText": '@%s="$1"' % event},
            })
        return {"isIncomplete": False, "items": items}

    # -- diagnostics -----------------------------------------------------

    def publish_all(self):
        for doc in list(self.docs.values()):
            self.send({
                "jsonrpc": "2.0",
                "method": "textDocument/publishDiagnostics",
                "params": {"uri": doc.uri, "diagnostics": self.diagnostics(doc)},
            })

    def diagnostics(self, doc):
        if not is_component(doc.text, doc.language_id):
            return []
        out = []
        ctx = self.resolve(doc)

        for imp in ctx["imports"]:
            if self.file_text(imp["path"]) is None:
                out.append({
                    "range": doc.range(imp["start"], imp["end"]), "severity": 1, "source": SOURCE,
                    "code": "teloce-ls/missing-component",
                    "message": "Cannot find component file '%s'." % imp["spec"],
                })

        template = self.template_block(doc)
        if not template:
            return out
        for tag in scan_tags(doc.text, template.content_start, template.content_end):
            imp = self.component_for_tag(ctx, tag["name"])
            text = imp and self.file_text(imp["path"])
            if text is None:
                continue
            if any(a == "v-bind" or a.startswith("v-bind=") for a in tag["attrs"]):
                continue  # v-bind="object" can supply any prop
            present = {normalize(re.sub(r"^(?:v-bind:|:)", "", a).split(".")[0]) for a in tag["attrs"]}
            missing = [p["name"] for p in read_component_file(text)["props"] if p["required"] and normalize(p["name"]) not in present]
            if missing:
                out.append({
                    "range": doc.range(tag["name_start"], tag["name_end"]), "severity": 2, "source": SOURCE,
                    "code": "teloce-ls/missing-prop",
                    "message": "Missing required prop%s of %s: %s." % ("s" if len(missing) > 1 else "", tag["name"], ", ".join(missing)),
                })
        return out


def word_at(text, offset):
    start = offset
    while start > 0 and re.match(r"[\w$]", text[start - 1]):
        start -= 1
    end = offset
    while end < len(text) and re.match(r"[\w$]", text[end]):
        end += 1
    return text[start:end]


def prop_summary(prop):
    parts = [prop["type"] or "any"]
    parts.append("required" if prop["required"] else "optional")
    if prop["default"] is not None:
        parts.append("default " + prop["default"])
    return ", ".join(parts)


def describe_component(tag_name, imp, declared):
    lines = ["**%s** - component" % tag_name, "", "`%s`" % imp["spec"], ""]
    if declared["props"]:
        lines.append("**Props**")
        for prop in declared["props"]:
            lines.append("- `%s`: %s" % (prop["name"], prop_summary(prop)))
    else:
        lines.append("No props declared.")
    if declared["emits"]:
        lines += ["", "**Events**"] + ["- `@%s`" % e for e in declared["emits"]]
    return "\n".join(lines)


def tag_context(text, template, offset):
    """What is being typed at offset inside the template: a tag name or an attribute."""
    lt = text.rfind("<", template.content_start, offset)
    if lt == -1 or text.startswith("<!--", lt):
        return None
    open_m = text.rfind("{{", template.content_start, offset)
    close_m = text.rfind("}}", template.content_start, offset)
    if open_m > close_m and open_m > lt:
        return None  # inside an interpolation

    quote = None
    for ch in text[lt + 1:offset]:
        if quote:
            if ch == quote:
                quote = None
        elif ch in "\"'":
            quote = ch
        elif ch == ">":
            return None  # the tag already closed
    if quote:
        return None  # inside an attribute value

    segment = text[lt + 1:offset]
    if segment.startswith("/"):
        return None
    if not re.search(r"\s", segment):
        if segment and not re.match(r"[A-Za-z]", segment):
            return None
        return {"kind": "tag-name", "prefix": segment, "start": lt + 1}

    name = re.match(r"[A-Za-z][\w:.-]*", segment)
    if not name or segment.rstrip().endswith("="):
        return None
    rest = segment[len(name.group(0)):]
    prefix = re.search(r"""[^\s="'<>]*$""", rest).group(0)
    return {
        "kind": "attribute", "tag": name.group(0), "prefix": prefix,
        "start": offset - len(prefix), "present": attr_names(rest[:len(rest) - len(prefix)]),
    }


def main():
    stdin = sys.stdin.buffer
    server = Server(sys.stdout.buffer)
    while True:
        message = read_message(stdin)
        if message is None:
            return 0
        server.handle(message)


if __name__ == "__main__":
    sys.exit(main())
