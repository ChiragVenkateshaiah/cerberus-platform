"""The local Cerberus app server (ADR 0037; step 21.2).

    python -m cerberus_app [--port 8765]      (make app)
    python -m cerberus_app --container        (inside the container image only)
    python -m cerberus_app --investigator     (make app-investigator)

Read only, except with `--investigator` (ADR 0039, step 21.11a): that flag adds the token-checked
/api/inv/ routes of console/cerberus_investigator, POST included; every other route stays GET only,
and without the flag the package is not imported. Recorded data by default; `--live` (21.6,
cerberus_app.live) adds live read-only answers through cerberus_console.api.dispatch. Binds
127.0.0.1 and nothing else, with one exception: container mode (ADR 0038 D1 and D2) binds 0.0.0.0
(IPv4) on the fixed port 8765 and refuses `--live` and every `AWS_*` variable. GET (and HEAD) only:
every other method gets one fixed 405. No CORS middleware. Fixed error bodies as in ADR 0024 rule
3: no error body holds request text, a stack trace or an exception message.

Layers, outside in:
  Guard (pure ASGI)   Host allowlist (DNS rebinding), Origin allowlist, per-response CSP nonce,
                      security headers on EVERY response, including its own refusals and a 500.
  FastAPI routes      /api/health, /api/runs, /api/runs/{id}, /api/replay/{id}, /api/security,
                      static files.
  /api/inv/*          only with --investigator: cerberus_investigator, inside the same Guard.

Frontend contract: the built app lives in console/web/dist (ADR 0040 D8). Its
index.html may hold the literal `__CSP_NONCE__` (for example
`<meta name="csp-nonce" content="__CSP_NONCE__">`); the server replaces every occurrence with
the nonce of that response. The same nonce is in the `style-src` of the CSP header. A page
without the placeholder is served unchanged. With no dist, the server generates a small
placeholder page.

On an unhandled error Starlette sends the fixed 500 body and re-raises. The Guard catches the
re-raise, so no traceback is printed to stderr either. Only the exception type name is logged.

The nonce, and the use of `style-src 'nonce-...'`, exist only here. The public edge CSP stays
`style-src 'self'`. `'unsafe-inline'` and `'unsafe-eval'` are never sent.
"""

import argparse
import contextlib
import json
import logging
import os
import secrets
import socket
import sys
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from starlette.exceptions import HTTPException as StarletteHTTPException

from cerberus_app import data as recorded
from cerberus_app import live as live_mode

log = logging.getLogger(__name__)

HOST = "127.0.0.1"
DEFAULT_PORT = 8765
# Container mode (ADR 0038 D1, D2). The one bind outside loopback, IPv4 only. The port is fixed at
# DEFAULT_PORT. Every message is fixed text: no variable name and no value is echoed.
CONTAINER_HOST = "0.0.0.0"  # noqa: S104 - reachable only through --container (ADR 0038 D1)
REFUSED_AWS_PREFIX = "AWS_"  # prefix, case-sensitive, any value including empty
CONTAINER_WARNING = "Warning: publish with -p 127.0.0.1:PORT:PORT only (PORT is 8765)."
WEB_DIST = Path(__file__).resolve().parents[1] / "web" / "dist"  # the Solid build (ADR 0040 D8)
NONCE_PLACEHOLDER = b"__CSP_NONCE__"

CSP_TEMPLATE = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'nonce-{nonce}'; "
    "font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; "
    "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; "
    "require-trusted-types-for 'script'"
)
STATIC_HEADERS = (
    (b"x-content-type-options", b"nosniff"),
    (b"referrer-policy", b"no-referrer"),
    (b"cache-control", b"no-store"),
    (b"x-frame-options", b"DENY"),
    (b"cross-origin-opener-policy", b"same-origin"),
    (b"cross-origin-resource-policy", b"same-origin"),
    (b"permissions-policy", b"camera=(), microphone=(), geolocation=()"),
)
_OWN_HEADERS = frozenset({b"content-security-policy", *(name for name, _ in STATIC_HEADERS)})

# Fixed answers (ADR 0024 rule 3). Bodies never hold request text.
REFUSED = {"ok": False, "error": "refused", "text": "That request is not allowed."}
FORBIDDEN = {"ok": False, "error": "forbidden", "text": "That request is not allowed."}
NOT_FOUND = {"ok": False, "error": "not_found", "text": "Not found."}
NOT_ALLOWED = {"ok": False, "error": "method_not_allowed", "text": "Only GET is allowed."}
UNAVAILABLE = {"ok": False, "error": "unavailable", "text": "Not available right now."}


def _wire(body: dict) -> bytes:
    return json.dumps(body, ensure_ascii=True, separators=(",", ":"), allow_nan=False).encode()


class FixedJSON(JSONResponse):
    media_type = "application/json; charset=utf-8"

    def render(self, content) -> bytes:
        return _wire(content)


def _answer(status: int, body: dict, **headers) -> FixedJSON:
    return FixedJSON(body, status_code=status, headers=headers or None)


# ---- the guard -------------------------------------------------------------------------


class Guard:
    """Pure ASGI wrapper around the whole app, so no response can skip a header."""

    def __init__(self, app, port: int):
        self.app = app
        self.hosts = frozenset({f"{HOST}:{port}"})
        self.origins = frozenset({f"http://{HOST}:{port}"})

    @staticmethod
    def _values(scope, name: bytes) -> list[str]:
        return [v.decode("latin-1") for k, v in scope["headers"] if k == name]

    async def __call__(self, scope, receive, send):
        kind = scope["type"]
        if kind == "lifespan":
            await self.app(scope, receive, send)
            return
        if kind != "http":  # no websocket on this surface
            await receive()
            await send({"type": "websocket.close", "code": 1008})
            return
        nonce = secrets.token_urlsafe(16)
        scope["cerberus_nonce"] = nonce
        csp = CSP_TEMPLATE.format(nonce=nonce).encode()

        started = []

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                started.append(message)
                kept = [(k, v) for k, v in message["headers"] if k.lower() not in _OWN_HEADERS]
                message = {
                    **message,
                    "headers": [*kept, (b"content-security-policy", csp), *STATIC_HEADERS],
                }
            await send(message)

        hosts = self._values(scope, b"host")
        origins = self._values(scope, b"origin")
        if len(hosts) != 1 or hosts[0].lower() not in self.hosts:
            await self._refuse(400, REFUSED, send_with_headers)
        elif origins and (len(origins) != 1 or origins[0] not in self.origins):
            await self._refuse(403, FORBIDDEN, send_with_headers)
        else:
            try:
                await self.app(scope, receive, send_with_headers)
            except Exception as exc:  # BaseException (cancel, shutdown) still passes
                log.warning("request failed after the handler: %s", type(exc).__name__)
                if not started:  # a stream that failed after its start keeps the sent status
                    with contextlib.suppress(Exception):  # the client is gone: no second traceback
                        await self._refuse(500, UNAVAILABLE, send_with_headers)

    @staticmethod
    async def _refuse(status: int, body: dict, send):
        raw = _wire(body)
        await send(
            {
                "type": "http.response.start",
                "status": status,
                "headers": [
                    (b"content-type", FixedJSON.media_type.encode()),
                    (b"content-length", str(len(raw)).encode()),
                ],
            }
        )
        await send({"type": "http.response.body", "body": raw})


# ---- static files ----------------------------------------------------------------------

_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".txt": "text/plain; charset=utf-8",
}

PLACEHOLDER = b"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="csp-nonce" content="__CSP_NONCE__">
<title>Cerberus local app</title>
<style nonce="__CSP_NONCE__">
body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:3rem auto;padding:0 1rem}
</style>
</head>
<body>
<h1>Cerberus local app</h1>
<p>The server is running on recorded data. The frontend is not built yet (console/web/dist).</p>
<p>Read-only endpoints: /api/health, /api/runs, /api/runs/{id}, /api/replay/{id}, /api/security.</p>
</body>
</html>
"""


def _static_files(dist: Path) -> dict[str, tuple[bytes, str]]:
    """relative posix path -> (bytes, content type). Allowlist by extension; no symlinks.

    Bytes are read once here, so a symlink swapped in after start-up is never followed.
    """
    files: dict[str, tuple[bytes, str]] = {}
    if not dist.is_dir():
        return files
    root = dist.resolve()
    for path in sorted(root.rglob("*")):
        ctype = _TYPES.get(path.suffix.lower())
        if ctype is None or path.is_symlink() or not path.is_file():
            continue
        if not path.resolve().is_relative_to(root):
            continue
        files[path.relative_to(root).as_posix()] = (path.read_bytes(), ctype)  # once, at start-up
    return files


# ---- the app ---------------------------------------------------------------------------


def create_app(
    port: int = DEFAULT_PORT,
    *,
    data: recorded.Data | None = None,
    dist: Path = WEB_DIST,
    live: live_mode.Live | None = None,
    investigator=None,
):
    """Build the guarded ASGI app. Loads (and gates) the recorded data when `data` is None.

    `live` (a live_mode.Live) adds a `live` section to /api/runs and /api/runs/{id}. The
    recorded data stays the base of every answer, with the same gate and the same headers.
    `investigator` (an ASGI app) takes every /api/inv path, behind the same Guard.
    """
    store = data if data is not None else recorded.load()
    files = _static_files(dist)
    has_dist = "index.html" in files
    api = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @api.exception_handler(StarletteHTTPException)
    async def _http_error(_request: Request, exc: StarletteHTTPException):
        if exc.status_code == 404:
            return _answer(404, NOT_FOUND)
        if exc.status_code == 405:
            return _answer(405, NOT_ALLOWED, allow="GET, HEAD")
        return _answer(400, REFUSED)

    @api.exception_handler(RequestValidationError)
    async def _invalid(_request: Request, _exc: RequestValidationError):
        return _answer(400, REFUSED)

    @api.exception_handler(live_mode.LiveGateError)
    async def _live_gate(_request: Request, _exc: live_mode.LiveGateError):
        log.warning("a live result failed the gate")  # fixed text: nothing of the result
        return _answer(503, UNAVAILABLE)

    @api.exception_handler(Exception)
    async def _failed(_request: Request, exc: Exception):
        log.warning("request failed: %s", type(exc).__name__)  # the type name only
        return _answer(500, UNAVAILABLE)

    @api.api_route("/api/health", methods=["GET", "HEAD"])
    def health():
        return _answer(
            200,
            {
                "ok": True,
                "mode": "live" if live is not None else "recorded",
                "frontend": "dist" if has_dist else "placeholder",
                # Set at start-up by create_app. No request sets it.
                "investigator": investigator is not None,
            },
        )

    @api.api_route("/api/runs", methods=["GET", "HEAD"])
    def runs():
        body = store.runs_body()
        if live is not None:
            body = {**body, "live": live.status()}
        return _answer(200, body)

    @api.api_route("/api/runs/{run_id}", methods=["GET", "HEAD"])
    def run_detail(run_id: str):
        detail = store.details.get(run_id)  # a lookup in the loaded data, never a path or query
        if detail is None:
            return _answer(404, NOT_FOUND)
        body = {"ok": True, "id": run_id, "detail": detail}
        if live is not None:
            body["live"] = live.run(run_id)  # run_id is a loaded recorded id here
        return _answer(200, body)

    @api.api_route("/api/security", methods=["GET", "HEAD"])
    def security_snapshot():
        # Recorded, gated at load (security.gate). No request value is read. An open finding
        # carries no location, package or advisory id (the gate enforces it). data.load raises on
        # a missing or invalid file, so the app does not start; the 503 below is defensive only.
        if store.security is None:
            return _answer(503, UNAVAILABLE)
        return _answer(200, {"ok": True, "security": store.security})

    @api.api_route("/api/replay/{window_id}", methods=["GET", "HEAD"])
    def replay_window(window_id: str):
        window = store.windows.get(window_id)
        if window is None:
            return _answer(404, NOT_FOUND)
        return _answer(200, {"ok": True, "window": window})

    def _page(request: Request) -> Response:
        if has_dist:
            body = files["index.html"][0]
        else:
            body = PLACEHOLDER
        nonce = request.scope["cerberus_nonce"].encode()
        return Response(
            body.replace(NONCE_PLACEHOLDER, nonce), media_type="text/html; charset=utf-8"
        )

    @api.api_route("/{path:path}", methods=["GET", "HEAD"])
    def static(path: str, request: Request):
        if path == "api" or path.startswith("api/"):
            return _answer(404, NOT_FOUND)
        if path in ("", "index.html"):
            return _page(request)
        entry = files.get(path)
        if entry is not None:
            return Response(entry[0], media_type=entry[1])
        if "." not in path.rsplit("/", 1)[-1]:  # a client route of the single page app
            return _page(request)
        return _answer(404, NOT_FOUND)

    if investigator is None:
        return Guard(api, port)

    async def routed(scope, receive, send):
        path = scope.get("path", "")
        if scope["type"] == "http" and (path == "/api/inv" or path.startswith("/api/inv/")):
            await investigator(scope, receive, send)
        else:
            await api(scope, receive, send)

    return Guard(routed, port)


def _account_id(env) -> str | None:
    value = env.get("CERBERUS_ACCOUNT_ID")
    return value if value and value.isdigit() and len(value) == 12 else None


def _container_refusal(args: argparse.Namespace, env) -> str | None:
    """Why container mode does not start, as a fixed sentence, or None (ADR 0038 D1, D2)."""
    if args.port is not None:
        return f"the port is fixed at {DEFAULT_PORT} in container mode."
    if args.live:
        return "live mode is not allowed in container mode."
    if args.decisions:
        return "decision marks are not allowed in container mode."
    if getattr(args, "house_rules", False):
        return "house rules are not allowed in container mode."
    if getattr(args, "scope", "cerberus") == "generic":
        return "the generic scope is not allowed in container mode."
    if args.investigator:
        return "the investigator is not allowed in container mode."
    if getattr(args, "bedrock", False):
        return "the Bedrock runtime is not allowed in container mode."
    if any(name.startswith(REFUSED_AWS_PREFIX) for name in env):
        return "container mode does not start when an AWS environment variable is set."
    return None


class _LiveUnavailable(Exception):
    """`--bedrock` cannot start: the runtime package or the AI home is not there. Fixed text."""


def _bedrock_models(env) -> dict:
    """The live models of `--bedrock`, offered from the committed files and the owner file.

    The runtime package is imported here and nowhere else in this module (plan milestone 2, item
    6): without boto3 the import fails and nothing starts. The offer itself is in
    cerberus_investigator.app.live_models_at_start, which reads the hashes at this start.
    """
    from cerberus_investigator import live_guard

    try:
        from cerberus_bedrock_runtime import runtime as bedrock_runtime
    except ImportError:
        raise _LiveUnavailable("needs boto3 (see console/README.md, Bedrock section)") from None
    try:
        ai_home = live_guard.expected_home()
    except live_guard.LiveRefused:
        raise _LiveUnavailable("needs the default AI home") from None
    from cerberus_investigator.app import live_models_at_start

    try:
        role_session = bedrock_runtime.owner_role_session()
    except Exception:  # e.g. a malformed config: the text is not shown, no traceback either
        raise _LiveUnavailable(
            "could not read the owner's login (see console/README.md, Bedrock section)"
        ) from None
    runtime_for = bedrock_runtime.runtime_for(role_session=role_session)
    try:
        return live_models_at_start(runtime_for, ai_home=ai_home)
    except Exception:  # any other error while the factories are built: one fixed line (BUG-7)
        raise _LiveUnavailable("the live models could not be built") from None


def _bind(host: str, port: int) -> socket.socket:
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        sock.bind((host, port))
    except OSError:
        sock.close()
        raise
    return sock


def _server_config(args: argparse.Namespace, env):
    """The config of this start, or None after one fixed error line. A bad file binds nothing."""
    from cerberus_investigator.server_config import ConfigError, load_server_config

    if args.directory is None:
        try:  # before the bind: a bad config file binds nothing (ADR 0050 D11.6)
            start_dir = os.getcwd()
        except OSError:
            print("cerberus: config error: the start folder cannot be read", file=sys.stderr)
            return None
    else:  # serve: the folder given, checked before any read (no echo of the argument)
        start_dir = _serve_folder(args.directory)
        if start_dir is None:
            print(
                "cerberus: config error: the start folder is missing or is not a folder",
                file=sys.stderr,
            )
            return None
    # only a narrowing is passed on: --scope generic is checked against the file, never applied
    overrides = {"scope": "cerberus"} if args.scope == "cerberus" else None
    try:
        return load_server_config(start_dir, env, overrides=overrides)
    except ConfigError as exc:  # the path, the reason and the key; never a value
        print(f"cerberus: config error: {exc}", file=sys.stderr)
        return None


MAX_FOLDER_BYTES = 4096  # the longest start folder argument; serve refuses a longer one


def _serve_folder(text: str) -> str | None:
    """The real path of the `serve` start folder, or None when it is refused. Never echoes it."""
    # a NUL, a control byte, a newline or a lone surrogate is not printable (str.isprintable)
    if not text or not text.isprintable():
        return None
    if len(os.fsencode(text)) > MAX_FOLDER_BYTES:
        return None
    try:
        real = os.path.realpath(text)
    except (OSError, ValueError):
        return None
    return real if os.path.isdir(real) else None


def main(argv: list[str], environ=None) -> int:
    if argv[:1] == ["service"]:  # the shared service (21.23f), before argparse
        from cerberus_app import service

        return service.command(argv[1:])
    env = os.environ if environ is None else environ
    parser = argparse.ArgumentParser(prog="cerberus_app", allow_abbrev=False)
    parser.add_argument("--host", help="only 127.0.0.1 is accepted (0.0.0.0 in container mode)")
    parser.add_argument("--port", help=f"default {DEFAULT_PORT}; refused in container mode")
    parser.add_argument(
        "--live",
        action="store_true",
        help="read live, read-only sources (needs short-lived ASIA session credentials)",
    )
    parser.add_argument(
        "--container",
        action="store_true",
        help="inside the container image only: bind 0.0.0.0:8765, recorded data only",
    )
    parser.add_argument(
        "--investigator",
        action="store_true",
        help="add the token-checked /api/inv routes (fake model only; synthetic text only)",
    )
    parser.add_argument(
        "--bedrock",
        action="store_true",
        help="offer the live models through the Bedrock runtime (needs --investigator)",
    )
    parser.add_argument(
        "--decisions",
        action="store_true",
        help="add the owner decision marks to the investigator (local only; needs --investigator)",
    )
    parser.add_argument(
        "--house-rules",
        action="store_true",
        help="read the owner house rules file at each new session (needs --investigator; "
        "cerberus scope; off by default)",
    )
    # The names of cerberus_investigator.scope.SCOPES. Literal here, so the package is not
    # imported without --investigator; a test holds the two equal.
    parser.add_argument(
        "--scope",
        choices=("cerberus", "generic"),
        help="cerberus narrows the scope of the global config file; generic never widens it "
        "(generic is local only)",
    )
    # `command` is checked by hand (not choices): argparse would echo a bad word in its error.
    # The fixed-line messages below never echo an argument. argparse still echoes an unrecognized
    # extra argument on stderr (exit 2): stderr only, never a log.
    parser.add_argument(
        "command", nargs="?", help="serve: the investigator server (as --investigator)"
    )
    parser.add_argument(
        "directory",
        nargs="?",
        help="with serve: the start folder of the project file search (default: this folder)",
    )
    args = parser.parse_args(argv)
    # A stray word or folder is an argparse exit (SystemExit 2), as an unknown argument was before
    # `serve` existed. parser.error prints a fixed line: it never echoes the argument.
    if args.directory is not None and args.command != "serve":
        parser.error("a directory needs the serve command")
    if args.directory is None and args.command not in (None, "serve"):
        parser.error("the only command is serve")
    if args.command == "serve":
        if args.live:
            print("Refused: serve does not take --live.", file=sys.stderr)
            return 2
        if args.container:
            print("Refused: serve does not take --container.", file=sys.stderr)
            return 2
        if args.bedrock:
            print("Refused: serve does not take --bedrock.", file=sys.stderr)
            return 2
        args.investigator = True  # serve is --investigator with a start folder
    container = args.container
    bind = CONTAINER_HOST if container else HOST
    if args.host is not None and args.host != bind:
        only = f"{CONTAINER_HOST} only in container mode" if container else f"{HOST} only"
        print(f"Refused: the app binds {only}.", file=sys.stderr)
        return 2
    if container:
        refusal = _container_refusal(args, env)
        if refusal:
            print(f"Refused: {refusal}", file=sys.stderr)
            return 2
    if args.decisions and not args.investigator:
        print("Refused: --decisions needs --investigator.", file=sys.stderr)
        return 2
    if args.bedrock and not args.investigator:
        print("Refused: --bedrock needs --investigator.", file=sys.stderr)
        return 2
    if args.house_rules and not args.investigator:
        print("Refused: --house-rules needs --investigator.", file=sys.stderr)
        return 2
    server_config = None
    if args.investigator:  # before the other checks and the bind: they need the effective scope
        server_config = _server_config(args, env)
        if server_config is None:
            return 2
        scope = server_config.values["scope"]  # the global file, narrowed by the flag
        if args.scope == "generic" and scope != "generic":
            print(
                "Refused: --scope generic cannot widen the scope; "
                "set scope in the global config file.",
                file=sys.stderr,
            )
            return 2
        if args.decisions and scope == "generic":
            print("Refused: decision marks need the cerberus scope.", file=sys.stderr)
            return 2
        if args.house_rules and scope == "generic":
            print("Refused: house rules need the cerberus scope.", file=sys.stderr)
            return 2
    try:
        port = DEFAULT_PORT if args.port is None else int(args.port)
    except ValueError:
        port = 0
    if not 1 <= port <= 65535:
        print("Refused: the port must be a number from 1 to 65535.", file=sys.stderr)
        return 2
    if args.live:
        try:
            live_mode.check_session_credentials(env)
        except live_mode.LiveRefused as exc:  # a fixed sentence, never a credential value
            print(f"Refused: {exc} See console/cerberus_app/README.md.", file=sys.stderr)
            return 2
    # after the refusals above, so a refused start does not need a build
    dist = WEB_DIST
    if not (dist / "index.html").is_file():
        # no fallback to the placeholder: the owner asked for the web build
        print(
            "Cannot start: console/web/dist/index.html is missing (run make web-build).",
            file=sys.stderr,
        )
        return 1
    try:
        store = recorded.load()
        reader = None
        if args.live:
            try:
                sources = live_mode.build_sources()
            except live_mode.LiveRefused as exc:
                print(f"Refused: {exc}", file=sys.stderr)
                return 2
            except ImportError:
                print(
                    "Cannot start: live mode needs boto3 (make app-live installs it).",
                    file=sys.stderr,
                )
                return 1
            reader = live_mode.Live(sources, store.details, account_id=_account_id(env))
        sock = investigator = None
        if args.investigator:
            live_models = None
            if args.bedrock:  # before the bind: a refused start binds nothing
                try:
                    live_models = _bedrock_models(env)
                except _LiveUnavailable as exc:
                    print(f"Cannot start: --bedrock {exc}.", file=sys.stderr)
                    return 1
            try:
                from cerberus_investigator.store import AlreadyRunning

                # Bind first: a start on a busy port must not replace the running token.
                sock = _bind(bind, port)
                from cerberus_investigator.app import build

                investigator = build(
                    live=reader,
                    decisions=args.decisions,
                    scope=server_config.values["scope"],
                    house_rules=args.house_rules,
                    live_models=live_models,
                )
            except AlreadyRunning:  # S2: the token file of the running server is not replaced
                sock.close()
                print(
                    "Cannot start: another investigator is running on this state folder. "
                    "Its token is not changed; stop it first.",
                    file=sys.stderr,
                )
                return 1
            except ImportError:
                print(
                    "Cannot start: the investigator needs agents on PYTHONPATH "
                    "(make app-investigator sets it).",
                    file=sys.stderr,
                )
                return 1
            except Exception as exc:  # the type name only
                print(
                    f"Cannot start: the investigator failed to start ({type(exc).__name__}).",
                    file=sys.stderr,
                )
                return 1
        if investigator is not None:
            investigator.server_config = server_config  # unused for now (ADR 0050 D11)
        app = create_app(port, data=store, dist=dist, live=reader, investigator=investigator)
    except recorded.DataError as exc:
        print(f"Cannot start: {exc}", file=sys.stderr)
        return 1
    import uvicorn

    mode = "live read-only sources through dispatch" if args.live else "recorded data"
    if container:
        print(CONTAINER_WARNING, file=sys.stderr, flush=True)
    access = "read only"
    if investigator is not None:
        access = "investigator routes on, fake model, synthetic text only; token: make inv-token"
        if args.decisions:
            access += "; decision marks on"
        if args.house_rules:
            access += "; house rules on"
    print(f"http://{HOST}:{port}/  ({mode}, {access}; Ctrl-C to stop)", flush=True)
    options = {
        "log_level": "warning",
        "access_log": False,
        "server_header": False,
        "proxy_headers": False,
        "ws": "none",
    }
    if sock is None:
        uvicorn.run(app, host=bind, port=port, **options)
    else:  # an open event stream must not hold Ctrl-C for its idle time
        config = uvicorn.Config(app, timeout_graceful_shutdown=2, **options)
        try:
            uvicorn.Server(config).run(sockets=[sock])
        except KeyboardInterrupt:  # uvicorn raises Ctrl-C again after shutdown; no traceback
            pass
    return 0
