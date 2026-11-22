"""Teloce VS Code extension: compile one component and report diagnostics.

Reads one JSON request on stdin:   {"source": "...", "filename": "/abs/App.vel"}
Writes one JSON reply on stdout:

  {"ok": true,  "success": bool, "version": "0.3.1",
   "diagnostics": {"errors": [...], "warnings": [...], "info": [...], "hints": [...]}}
  {"ok": false, "error": "teloce_missing" | "failed", "detail": "..."}

It uses teloce-py's own compiler, so the editor shows exactly what
`teloce build` would. Nothing is written to disk. Anything the compiler prints
is kept off stdout so the reply is always a single JSON document.
"""
import contextlib
import io
import json
import sys


def reply(payload):
    sys.stdout.write(json.dumps(payload, default=str))
    sys.stdout.flush()


def main():
    try:
        request = json.load(sys.stdin)
        source = request["source"]
        filename = request.get("filename") or "<input>"
    except Exception as exc:  # malformed request
        reply({"ok": False, "error": "failed", "detail": "bad request: %s" % exc})
        return 0

    try:
        from teloce.compiler.compiler import compile as teloce_compile
    except Exception as exc:
        reply({"ok": False, "error": "teloce_missing", "detail": str(exc)})
        return 0

    try:
        import teloce

        version = getattr(teloce, "__version__", None)
    except Exception:
        version = None

    noise = io.StringIO()
    try:
        with contextlib.redirect_stdout(noise), contextlib.redirect_stderr(noise):
            result = teloce_compile(source, filename)
    except Exception as exc:
        reply({"ok": False, "error": "failed", "detail": "%s: %s" % (type(exc).__name__, exc)})
        return 0

    diagnostics = result.get("diagnostics") or {}
    reply(
        {
            "ok": True,
            "success": bool(result.get("success")),
            "version": version,
            "diagnostics": {
                level: diagnostics.get(level, []) for level in ("errors", "warnings", "info", "hints")
            },
        }
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
