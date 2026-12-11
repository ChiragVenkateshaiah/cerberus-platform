// Sets the stored theme on <html> before the first paint. It is a classic, blocking script from
// the same origin (the CSP forbids an inline script). It mirrors src/lib/theme.ts: the same key,
// the same three values, "system" means no attribute. It creates no HTML and reads no URL.
/* global window, document */
(function () {
  try {
    var pref = window.localStorage.getItem("cerberus-console-theme");
    if (pref === "light" || pref === "dark") {
      document.documentElement.setAttribute("data-theme", pref);
    }
  } catch {
    // storage blocked: the CSS follows the operating system
  }
})();
