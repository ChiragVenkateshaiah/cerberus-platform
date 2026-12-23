// The version texts of the terminal client and the run client (21.21 S2). The values come from
// version.gen.ts, which tools/version/check.py writes from VERSION and the names table.
import { CERBERUS_CODENAME, CERBERUS_STABILITY, CERBERUS_VERSION } from "./version.gen";

/** The one line that `--version` prints. Fixed text: no server, no token, no file. */
export const VERSION_LINE = `cerberus ${CERBERUS_VERSION} ${CERBERUS_CODENAME} ${CERBERUS_STABILITY}`;

/** The footer text of the terminal client. The web page shows the same text at build time. */
export const FOOTER_VERSION = `Cerberus ${CERBERUS_VERSION} ${CERBERUS_CODENAME} (${CERBERUS_STABILITY})`;
