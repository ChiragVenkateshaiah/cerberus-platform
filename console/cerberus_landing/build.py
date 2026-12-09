"""Builds the site into a directory. Deterministic: the same inputs give the same bytes.

Inputs: content.toml, Phases.md, the run records, the optional scale charts and
the files in this package. No clock, no locale, no network. Asset names carry a
hash of their content, so the publish step can mark them immutable.
"""

import hashlib
import json
import re
import tomllib
from dataclasses import dataclass
from html.parser import HTMLParser
from pathlib import Path

from cerberus_landing import console_page, icons, journey, page, phases, pwa, runs

PKG = Path(__file__).resolve().parent
EXPECTED_CHARTS = ("cost-per-million-events", "run-time-per-state", "transform-throughput")
MAX_CHART_BYTES = 64 * 1024
CONSOLE = PKG.parent / "cerberus_console"
LIGHT_THEME = "#f1f4f8"  # --bg of the light theme in console.css
CONSOLE_FILES = ("records.py", "sanitize.py", "grammar.py", "config.py")
# The run explorer data that 19.1a commits; the console page loads a hashed copy of it.
EXPLORER = PKG.parents[1] / "observability" / "showcase" / "explorer.json"
_SCHEME = re.compile(r"^[A-Za-z][A-Za-z0-9+.-]*:")
_CTRL = re.compile(r"[\t\r\n]")
# A flat file name: no scheme, no slash and no backslash, so it stays on this site.
_SCRIPT_SRC = re.compile(r"[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*\.js")
_BANNED_TAGS = ("iframe", "object", "embed", "base", "form")
_URL_ATTRS = ("href", "xlink:href", "src")
_BANNED_ATTRS = ("srcset", "action", "formaction")


class BuildError(Exception):
    pass


@dataclass(frozen=True)
class BuildInfo:
    build_id: str
    files: tuple[str, ...]
    total_bytes: int


class _Scan(HTMLParser):
    def __init__(self, kind: str):
        super().__init__(convert_charrefs=True)
        self.kind = kind
        self.problems: list[str] = []
        self._in_style = False
        self.in_script = False
        self._scripts = 0
        self._svg_depth = 0

    def handle_starttag(self, tag, attrs):
        if tag == "svg":
            self._svg_depth += 1
        if tag == "script":
            self._script(attrs)
        if tag == "style" and self.kind != "chart":
            self.problems.append("style element")
        if tag == "style":
            self._in_style = True
        if tag in _BANNED_TAGS:
            self.problems.append(f"{tag} element")
        if tag == "meta" and any(n == "http-equiv" for n, _ in attrs):
            self.problems.append("meta http-equiv")
        for name, value in attrs:
            # Browsers drop tabs and newlines inside a URL, so "java\tscript:" still runs.
            value = _CTRL.sub("", value or "").strip()
            if name.startswith("on"):
                self.problems.append(f"event handler {name}")
            if name == "style":
                self.problems.append("style attribute")
            if name in _BANNED_ATTRS:
                self.problems.append(f"{name} attribute")
            if value.lower().startswith("javascript:"):
                self.problems.append("javascript: URL")
            if name in _URL_ATTRS:
                self._link(tag, name, value)

    def handle_startendtag(self, tag, attrs):
        if tag == "script":  # a browser ignores the slash, so what follows is script
            self.problems.append("self-closing script element")
        super().handle_startendtag(tag, attrs)

    def handle_endtag(self, tag):
        if tag == "style":
            self._in_style = False
        if tag == "script":
            self.in_script = False
        if tag == "svg" and self._svg_depth:
            self._svg_depth -= 1

    def _script(self, attrs):
        """The page may hold one `<script src="name.js" defer>`; an SVG holds none."""
        self.in_script = True
        self._scripts += 1
        if self.kind != "page" or self._svg_depth:
            self.problems.append("script element in an SVG")
        elif sorted(name for name, _ in attrs) != ["defer", "src"]:
            self.problems.append("script element without exactly src and defer")
        elif not _SCRIPT_SRC.fullmatch(dict(attrs)["src"] or ""):
            self.problems.append("script element whose src is not a relative .js name")
        elif self._scripts > 1:
            self.problems.append("second script element")

    def handle_data(self, data):
        if self.in_script:
            self.problems.append("script element with a body")
        if self._in_style and self.kind == "chart":
            lowered = data.lower()
            if "@import" in lowered:
                self.problems.append("@import in a chart style")
            if "url(" in lowered:
                self.problems.append("url( in a chart style")

    def _link(self, tag, name, value):
        if self.kind == "chart":
            self.problems.append(f"{name} in a chart")
        elif value.startswith("#"):
            return
        elif tag == "a" and name == "href" and page.is_allowed_external(value):
            return
        elif _SCHEME.match(value) or value.startswith("//"):
            self.problems.append(f"non-relative {name} on {tag}: {value}")


def csp_problems(markup: str, kind: str = "page") -> list[str]:
    """What would break the edge CSP or the link rules.

    kind is "page", "svg" (the diagram that is inlined in the page) or "chart".
    Only a page may load a script.
    """
    scan = _Scan(kind)
    scan.feed(markup)
    scan.close()
    if scan.in_script:
        scan.problems.append("unclosed script element")
    return scan.problems


class _Chart(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root: dict = {}
        self.title = ""
        self._in_title = False

    def handle_starttag(self, tag, attrs):
        if tag == "svg" and not self.root:
            self.root = {k: v or "" for k, v in attrs}
        self._in_title = tag == "title" and not self.title

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False

    def handle_data(self, data):
        if self._in_title:
            self.title += data


def _chart_size(root: dict) -> tuple[int, int]:
    try:
        return int(float(root["width"])), int(float(root["height"]))
    except (KeyError, ValueError):
        pass
    try:
        _, _, w, h = root["viewbox"].split()
        return int(float(w)), int(float(h))
    except (KeyError, ValueError):
        raise BuildError("chart has no usable width/height or viewBox") from None


def _digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:10]


def _read_charts(charts_dir: Path, c: dict):
    """(Chart list, [(path in output, bytes)], [input label, bytes]). Empty if absent."""
    charts, outputs, inputs = [], [], []
    captions = c["scale"]["captions"]
    for stem in EXPECTED_CHARTS:
        path = charts_dir / f"{stem}.svg"
        if not path.is_file():
            continue
        data = path.read_bytes()
        if len(data) > MAX_CHART_BYTES:
            raise BuildError(f"{path.name} is larger than {MAX_CHART_BYTES} bytes")
        markup = data.decode("utf-8")
        problems = csp_problems(markup, "chart")
        if problems:
            raise BuildError(f"{path.name}: {', '.join(problems)}")
        parsed = _Chart()
        parsed.feed(markup)
        title = " ".join(parsed.title.split())
        if not title:
            raise BuildError(f"{path.name} has no <title>")
        width, height = _chart_size(parsed.root)
        name = f"img/{stem}.{_digest(data)}.svg"
        charts.append(page.Chart(name, title, width, height, captions.get(stem, "")))
        outputs.append((name, data))
        inputs.append((f"chart/{stem}", data))
    return charts, outputs, inputs


def build(
    out: Path, runs_dir: Path, phases_file: Path, charts_dir: Path, explorer_file: Path = EXPLORER
) -> BuildInfo:
    content_bytes = (PKG / "content.toml").read_bytes()
    c = tomllib.loads(content_bytes.decode("utf-8"))
    phases_bytes = phases_file.read_bytes()
    try:
        plist = phases.parse(phases_bytes.decode("utf-8"))
    except phases.PhasesError as exc:
        raise BuildError(f"Phases.md: {exc}") from exc
    if sorted(c["phases"]) != sorted(f"p{p.number}" for p in plist):
        raise BuildError("content.toml [phases] does not match the phases in Phases.md")

    try:
        featured_runs = journey.load(runs_dir)
    except journey.JourneyError as exc:
        raise BuildError(str(exc)) from exc
    latest, n_records, n_ok = runs.pick(runs_dir)
    charts, chart_outputs, chart_inputs = _read_charts(charts_dir, c)

    css = (PKG / "static" / "site.css").read_bytes()
    js = (PKG / "static" / "site.js").read_bytes()
    favicon = (PKG / "static" / "favicon.svg").read_bytes()
    arch = (PKG / "architecture.svg").read_text(encoding="utf-8")
    problems = csp_problems(arch, "svg")
    if problems:
        raise BuildError(f"architecture.svg: {', '.join(problems)}")

    try:
        explorer = Path(explorer_file).read_bytes()
        if json.loads(explorer.decode("utf-8")).get("schema_version") != 1:
            raise ValueError("schema_version is not 1")
    except (OSError, ValueError, AttributeError) as exc:
        raise BuildError(f"explorer.json: {exc}") from exc
    console_css = (PKG / "static" / "console.css").read_bytes()
    console_js = (PKG / "static" / "console.js").read_bytes()
    try:
        icon_bytes = {name: (PKG / "static" / "icons" / name).read_bytes() for name in icons.SPECS}
        sw_template = (PKG / "static" / "sw.js").read_bytes()
    except OSError as exc:
        raise BuildError(f"PWA file: {exc}") from exc

    # The build id covers every input byte and the builder's own code.
    inputs = [("content", content_bytes), ("phases", phases_bytes), ("css", css), ("js", js)]
    inputs += [("favicon", favicon), ("architecture", arch.encode("utf-8"))]
    inputs += chart_inputs
    inputs += [("console_css", console_css), ("console_js", console_js), ("explorer", explorer)]
    inputs += [("sw", sw_template)] + [(f"icon/{n}", b) for n, b in sorted(icon_bytes.items())]
    for path in sorted(Path(runs_dir).glob("*.json")):
        inputs.append((f"run/{path.name}", path.read_bytes()))
    for path in sorted(PKG.glob("*.py")):
        inputs.append((f"code/{path.name}", path.read_bytes()))
    for name in CONSOLE_FILES:  # the page reads records through these modules
        inputs.append((f"code/cerberus_console/{name}", (CONSOLE / name).read_bytes()))
    h = hashlib.sha256()
    for label, data in inputs:
        h.update(f"{label}\0{len(data)}\0".encode())
        h.update(data)
    build_id = h.hexdigest()

    css_name = f"site.{_digest(css)}.css"
    js_name = f"site.{_digest(js)}.js"
    icon_name = f"favicon.{_digest(favicon)}.svg"
    index = page.render(
        c,
        plist,
        featured_runs,
        latest,
        n_records,
        n_ok,
        charts,
        arch,
        css_name,
        js_name,
        icon_name,
        build_id,
    )
    problems = csp_problems(index)
    if problems:
        raise BuildError(f"index.html: {', '.join(sorted(set(problems)))}")

    # The console page sits in console/ and names its files without a directory.
    c_css = f"console.{_digest(console_css)}.css"
    c_js = f"console.{_digest(console_js)}.js"
    c_data = f"explorer.{_digest(explorer)}.json"
    icon_names = {n: f"{n.rsplit('.', 1)[0]}.{_digest(b)}.png" for n, b in icon_bytes.items()}
    manifest = pwa.manifest(icon_names)
    m_name = f"manifest.{_digest(manifest)}.webmanifest"
    links = console_page.pwa_links(m_name, icon_names["icon-192.png"], LIGHT_THEME, pwa.THEME)
    shell = console_page.render(c_css, c_js, c_data, f"../{icon_name}", build_id, links)
    notice = pwa.offline_page(c_css, f"../{icon_name}", build_id)
    for label, markup in (("console/index.html", shell), ("console/offline.html", notice)):
        problems = csp_problems(markup)
        if problems:
            raise BuildError(f"{label}: {', '.join(sorted(set(problems)))}")
    # The worker may cache these static files and no others.
    try:
        worker = pwa.service_worker(build_id, ["index.html", "offline.html", c_css, c_js, c_data])
    except pwa.PwaError as exc:
        raise BuildError(f"console/sw.js: {exc}") from exc

    files = [
        ("index.html", index.encode("utf-8")),
        ("console/index.html", shell.encode("utf-8")),
        ("console/offline.html", notice.encode("utf-8")),
        ("console/sw.js", worker),
        (f"console/{m_name}", manifest),
        *[(f"console/{icon_names[n]}", b) for n, b in sorted(icon_bytes.items())],
        (f"console/{c_css}", console_css),
        (f"console/{c_js}", console_js),
        (f"console/{c_data}", explorer),
        (css_name, css),
        (js_name, js),
        (icon_name, favicon),
        *chart_outputs,
    ]
    out = Path(out)
    for name, data in files:
        target = out / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    return BuildInfo(build_id, tuple(sorted(n for n, _ in files)), sum(len(b) for _, b in files))
