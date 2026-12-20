# Third-party notices

This file lists the third-party packages that the console clients and the console image use at run time.
It is generated from the installed packages (`bun install --frozen-lockfile`, see `console/bun.lock`).

Scope: the `dependencies` of `console/client-core`, `console/tui` and `console/web`, their transitive runtime
dependencies, the platform packages of `@opentui/core`, and the peer `web-tree-sitter`. The web build is copied
into the console image (`console/Dockerfile`). Some packages here are build-time tools and may not be in a shipped file;
this list does not check the built bundle.

Columns: the version is from the installed `package.json` (same as the lockfile). The license is the `license` field
as written there (an SPDX identifier). The source URL is the `repository` field, made into a plain https URL, or the
`homepage` field when there is no repository. `not read` means the file was not on disk or had no such field.

| Package | Version | License | Source URL |
|---|---|---|---|
| @babel/code-frame | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/compat-data | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/core | 7.29.7 | MIT | https://github.com/babel/babel |
| @babel/generator | 7.29.19 | MIT | https://github.com/babel/babel |
| @babel/helper-annotate-as-pure | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/helper-compilation-targets | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/helper-create-class-features-plugin | 7.29.18 | MIT | https://github.com/babel/babel |
| @babel/helper-globals | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/helper-member-expression-to-functions | 7.29.18 | MIT | https://github.com/babel/babel |
| @babel/helper-module-imports | 7.18.6 | MIT | https://github.com/babel/babel |
| @babel/helper-module-imports | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/helper-module-transforms | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/helper-optimise-call-expression | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/helper-plugin-utils | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/helper-replace-supers | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/helper-skip-transparent-expression-wrappers | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/helper-string-parser | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/helper-validator-identifier | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/helper-validator-option | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/helpers | 7.29.19 | MIT | https://github.com/babel/babel |
| @babel/parser | 7.29.19 | MIT | https://github.com/babel/babel |
| @babel/plugin-syntax-jsx | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/plugin-syntax-typescript | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/plugin-transform-modules-commonjs | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/plugin-transform-typescript | 7.29.19 | MIT | https://github.com/babel/babel |
| @babel/preset-typescript | 7.27.1 | MIT | https://github.com/babel/babel |
| @babel/template | 7.29.17 | MIT | https://github.com/babel/babel |
| @babel/traverse | 7.29.18 | MIT | https://github.com/babel/babel |
| @babel/types | 7.29.18 | MIT | https://github.com/babel/babel |
| @corvu/utils | 0.4.2 | MIT | https://github.com/corvudev/corvu |
| @floating-ui/core | 1.8.0 | MIT | https://github.com/floating-ui/floating-ui |
| @floating-ui/dom | 1.8.0 | MIT | https://github.com/floating-ui/floating-ui |
| @floating-ui/utils | 0.2.12 | MIT | https://github.com/floating-ui/floating-ui |
| @internationalized/number | 3.6.10 | Apache-2.0 | https://github.com/adobe/react-spectrum |
| @jridgewell/gen-mapping | 0.3.13 | MIT | https://github.com/jridgewell/sourcemaps |
| @jridgewell/remapping | 2.3.5 | MIT | https://github.com/jridgewell/sourcemaps |
| @jridgewell/resolve-uri | 3.1.3 | MIT | https://github.com/jridgewell/resolve-uri |
| @jridgewell/sourcemap-codec | 1.6.0 | MIT | https://github.com/jridgewell/sourcemaps |
| @jridgewell/trace-mapping | 0.3.31 | MIT | https://github.com/jridgewell/sourcemaps |
| @kobalte/core | 0.13.15 | MIT | https://github.com/kobaltedev/kobalte |
| @kobalte/utils | 0.9.3 | MIT | https://github.com/kobaltedev/kobalte |
| @opentui/core | 0.9.17 | MIT | https://github.com/anomalyco/opentui |
| @opentui/core-darwin-arm64 | not read | not read | not read |
| @opentui/core-darwin-x64 | not read | not read | not read |
| @opentui/core-linux-arm64 | not read | not read | not read |
| @opentui/core-linux-arm64-musl | not read | not read | not read |
| @opentui/core-linux-x64 | 0.9.17 | MIT AND LGPL-2.1-or-later | https://github.com/anomalyco/opentui |
| @opentui/core-linux-x64-musl | not read | not read | not read |
| @opentui/core-win32-arm64 | not read | not read | not read |
| @opentui/core-win32-x64 | not read | not read | not read |
| @opentui/solid | 0.9.17 | MIT | https://github.com/anomalyco/opentui |
| @solid-primitives/event-listener | 2.4.8 | MIT | https://github.com/solidjs-community/solid-primitives |
| @solid-primitives/keyed | 1.5.3 | MIT | https://github.com/solidjs-community/solid-primitives |
| @solid-primitives/map | 0.4.13 | MIT | https://github.com/solidjs-community/solid-primitives |
| @solid-primitives/media | 2.3.8 | MIT | https://github.com/solidjs-community/solid-primitives |
| @solid-primitives/props | 3.2.6 | MIT | https://github.com/solidjs-community/solid-primitives |
| @solid-primitives/refs | 1.1.6 | MIT | https://github.com/solidjs-community/solid-primitives |
| @solid-primitives/resize-observer | 2.2.2 | MIT | https://github.com/solidjs-community/solid-primitives |
| @solid-primitives/rootless | 1.5.6 | MIT | https://github.com/solidjs-community/solid-primitives |
| @solid-primitives/static-store | 0.1.6 | MIT | https://github.com/solidjs-community/solid-primitives |
| @solid-primitives/trigger | 1.2.6 | MIT | https://github.com/solidjs-community/solid-primitives |
| @solid-primitives/utils | 6.4.3 | MIT | https://github.com/solidjs-community/solid-primitives |
| @swc/helpers | 0.5.24 | Apache-2.0 | https://github.com/swc-project/swc |
| ansi-regex | 6.6.0 | MIT | https://github.com/chalk/ansi-regex |
| babel-plugin-jsx-dom-expressions | 0.40.14 | MIT | https://github.com/ryansolid/dom-expressions/blob/main/packages/babel-plugin-jsx-dom-expressions |
| babel-preset-solid | 1.9.16 | MIT | https://github.com/solidjs/solid/blob/main/packages/babel-preset-solid |
| baseline-browser-mapping | 2.11.44 | Apache-2.0 | https://github.com/web-platform-dx/baseline-browser-mapping |
| browserslist | 4.29.6 | MIT | https://github.com/browserslist/browserslist |
| bun-ffi-structs | 0.3.1 | MIT | https://github.com/anomalyco/bun-ffi-structs |
| caniuse-lite | 1.0.30001833 | CC-BY-4.0 | https://github.com/browserslist/caniuse-lite |
| convert-source-map | 2.0.0 | MIT | https://github.com/thlorenz/convert-source-map |
| csstype | 3.2.4 | MIT | https://github.com/frenic/csstype |
| debug | 4.4.3 | MIT | https://github.com/debug-js/debug |
| diff | 9.0.0 | BSD-3-Clause | https://github.com/kpdecker/jsdiff |
| electron-to-chromium | 1.5.506 | ISC | https://github.com/Kilian/electron-to-chromium |
| emoji-regex | 10.6.0 | MIT | https://github.com/mathiasbynens/emoji-regex |
| entities | 6.0.1 | BSD-2-Clause | https://github.com/fb55/entities |
| entities | 7.0.1 | BSD-2-Clause | https://github.com/fb55/entities |
| escalade | 3.2.0 | MIT | https://github.com/lukeed/escalade |
| gensync | 1.0.0-beta.2 | MIT | https://github.com/loganfsmyth/gensync |
| get-east-asian-width | 1.7.0 | MIT | https://github.com/sindresorhus/get-east-asian-width |
| html-entities | 2.3.3 | MIT | https://github.com/mdevils/html-entities |
| js-tokens | 4.0.0 | MIT | https://github.com/lydell/js-tokens |
| jsesc | 3.1.0 | MIT | https://github.com/mathiasbynens/jsesc |
| json5 | 2.2.3 | MIT | https://github.com/json5/json5 |
| lru-cache | 5.1.1 | ISC | https://github.com/isaacs/node-lru-cache |
| ms | 2.1.3 | MIT | https://github.com/vercel/ms |
| node-releases | 2.0.69 | MIT | https://github.com/chicoxyzzy/node-releases |
| parse5 | 7.3.0 | MIT | https://github.com/inikulin/parse5 |
| picocolors | 1.1.1 | ISC | https://github.com/alexeyraspopov/picocolors |
| s-js | 0.4.9 | MIT | https://github.com/adamhaile/S |
| semver | 6.3.2 | ISC | https://github.com/npm/node-semver |
| seroval | 1.6.12 | MIT | https://github.com/lxsmnsyc/seroval |
| seroval-plugins | 1.6.12 | MIT | https://github.com/lxsmnsyc/seroval |
| solid-js | 1.9.21 | MIT | https://github.com/solidjs/solid |
| solid-presence | 0.2.0 | MIT | https://github.com/corvudev/corvu |
| solid-prevent-scroll | 0.1.11 | MIT | https://github.com/corvudev/corvu |
| string-width | 7.2.0 | MIT | https://github.com/sindresorhus/string-width |
| strip-ansi | 7.2.0 | MIT | https://github.com/chalk/strip-ansi |
| update-browserslist-db | 1.4.0 | MIT | https://github.com/browserslist/update-db |
| web-tree-sitter | 0.25.10 | MIT | https://github.com/tree-sitter/tree-sitter |
| yallist | 3.1.1 | ISC | https://github.com/isaacs/yallist |
