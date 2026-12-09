"""Renders console/index.html, the shell of Cerberus Console v0.1 (plan 19.1b PR1 to PR3; ADR 0035).

A string.Template with fixed text. Nothing from the data file goes into the HTML: the
script reads the data file later and writes text only. The page has one deferred script
file, one stylesheet, no inline script, no style element or attribute, no event handler,
no form and no absolute URL (the edge CSP forbids them; build.csp_problems checks).
The shell is for a replay of a frozen synthetic sample. It makes no model call.
"""

from html import escape as e
from string import Template

# The fixed labels. The script never overwrites them and the tests look for them.
LABEL_DEMO = "Demo, synthetic data"
LABEL_PUBLIC = "Public, read-only"
LABEL_ILLUSTRATIVE = "Illustrative values / synthetic"
LABEL_SYNTHETIC_BANK = "Data is synthetic, the bank is (fictional)"
LABEL_REPLAY = "Replay of a frozen synthetic sample, no model call"
LABEL_CHAT_OFF = "Chat is off in this version"

LIMITS_LINE = "No model cost in this version. This is a replay."
EVIDENCE_EMPTY = "Select a citation in an answer to see the tool result behind it."
SESSIONS_EMPTY = "No sessions in this version yet."
RUN_FACTS_EMPTY = "Select a run in the table to see its facts."
SUGGESTIONS = ("Which issuer drove the spike?", "What did the 100M take cost per million events?")
DESCRIPTION = "A public, read-only demo console. Synthetic data, no model call."

PAGE = Template("""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cerberus Console</title>
<meta name="description" content="$description">
<meta name="robots" content="noindex">
<meta name="cerberus-build" content="$build_id">
<meta name="cerberus-data" content="$data">
<link rel="icon" href="$favicon" type="image/svg+xml">
$pwa_links
<link rel="stylesheet" href="$css">
<script src="$js" defer></script>
</head>
<body>
<a class="skip" href="#main">Skip to the content</a>
<noscript><p class="banner"><strong>JavaScript is off.</strong>
This page needs JavaScript to switch views and load data.</p></noscript>
<div class="app" id="app" data-tab="chat">
<header class="top">
<div class="brand">
<svg class="mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false" fill="none"
stroke="currentColor" stroke-width="2"><circle cx="8" cy="9" r="4"/><circle cx="16" cy="6" r="4"/>
<circle cx="24" cy="9" r="4"/><path d="M5 14c0 8 4 12 11 12s11-4 11-12"/></svg>
<span>Cerberus Console</span>
</div>
<span class="pill accent">$demo</span>
<span class="pill">$public</span>
<span class="spacer"></span>
<button class="btn menu" id="menu" type="button" aria-expanded="false"
aria-controls="sessions">Sessions</button>
<button class="btn" id="theme" type="button">Theme</button>
</header>
<div class="banners">
<p class="banner" id="offline" role="status" hidden><strong>You are offline.</strong>
The page keeps working with what it has loaded.</p>
<p class="banner" id="load-failed" role="alert" hidden><strong>The data did not load.</strong>
The shell still works. Reload the page to try again.</p>
</div>
<nav class="side" aria-label="Console">
<div>
<p class="label">Views</p>
<button class="navbtn" id="nav-chat" type="button" aria-current="page">Chat</button>
<button class="navbtn" id="nav-runs" type="button">Run explorer</button>
</div>
<div class="sessions" id="sessions" data-open="false">
<p class="label">Sessions</p>
<p class="empty">$sessions_empty</p>
</div>
<div class="status">
<p>$chat_off</p>
<p>$synthetic_bank</p>
</div>
</nav>
<main class="main" id="main">
<div class="panel" id="panel-chat" role="tabpanel" aria-labelledby="tab-chat">
<div class="mainhead"><h1 id="view-title" tabindex="-1">Chat</h1></div>
<section class="view" id="view-chat" aria-label="Chat">
<div class="scroll">
<p class="pill">$replay</p>
<p class="sr" id="replay-live" role="status" aria-live="polite" aria-atomic="true"></p>
<div id="chat-body"></div>
</div>
<div class="composer">
<ul class="suggest" aria-label="Example questions, not active in this version">
$suggestions
</ul>
<div class="row">
<textarea id="ask" aria-label="Message" placeholder="$chat_off" rows="1"
disabled></textarea>
<button class="btn primary" id="send" type="button" disabled>Send</button>
</div>
</div>
</section>
<section class="view" id="view-runs" aria-label="Run explorer" hidden>
<div class="runs" id="runs-body"></div>
</section>
</div>
</main>
<aside class="inspector" aria-label="Inspector">
<div class="panel" id="panel-evidence" role="tabpanel"
aria-labelledby="tab-evidence">
<section class="card" aria-labelledby="h-limits">
<h2 id="h-limits">Session limits</h2>
<p>$limits</p>
</section>
<section class="card" aria-labelledby="h-run">
<h2 id="h-run">Selected run</h2>
<div id="run-facts"><p class="empty">$run_facts_empty</p></div>
</section>
<section class="card" aria-labelledby="h-evidence">
<h2 id="h-evidence">Evidence</h2>
<div id="evidence"><p class="empty">$evidence_empty</p></div>
<p class="empty">$illustrative</p>
</section>
</div>
</aside>
<div class="tabs" role="tablist" aria-label="Panels">
<button class="tab" id="tab-chat" type="button" role="tab" aria-selected="true"
aria-controls="panel-chat">Conversation</button>
<button class="tab" id="tab-evidence" type="button" role="tab" aria-selected="false"
aria-controls="panel-evidence" tabindex="-1">Evidence</button>
</div>
</div>
</body>
</html>
""")


def pwa_links(manifest: str, touch_icon: str, light: str, dark: str) -> str:
    """The install links (19.3): the manifest, the touch icon and the two theme colours."""
    return "\n".join(
        (
            f'<link rel="manifest" href="{e(manifest)}">',
            f'<link rel="apple-touch-icon" href="{e(touch_icon)}">',
            f'<meta name="theme-color" content="{e(light)}" media="(prefers-color-scheme: light)">',
            f'<meta name="theme-color" content="{e(dark)}" media="(prefers-color-scheme: dark)">',
        )
    )


def render(
    css: str,
    js: str,
    data: str,
    favicon: str,
    build_id: str,
    pwa: str = "",
) -> str:
    """The shell. Every argument is a file name or the build id; all text is fixed.

    `pwa` is the output of pwa_links(), or empty for a shell without the install links.
    """
    return PAGE.substitute(
        pwa_links=pwa,
        description=e(DESCRIPTION),
        build_id=e(build_id),
        data=e(data),
        favicon=e(favicon),
        css=e(css),
        js=e(js),
        demo=e(LABEL_DEMO),
        public=e(LABEL_PUBLIC),
        sessions_empty=e(SESSIONS_EMPTY),
        chat_off=e(LABEL_CHAT_OFF),
        synthetic_bank=e(LABEL_SYNTHETIC_BANK),
        replay=e(LABEL_REPLAY),
        suggestions="\n".join(f'<li class="sugg">{e(s)}</li>' for s in SUGGESTIONS),
        limits=e(LIMITS_LINE),
        evidence_empty=e(EVIDENCE_EMPTY),
        run_facts_empty=e(RUN_FACTS_EMPTY),
        illustrative=e(LABEL_ILLUSTRATIVE),
    )
