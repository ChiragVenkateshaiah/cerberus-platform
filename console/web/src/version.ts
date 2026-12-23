// The release line of the footer (21.21 S2): "Cerberus <VERSION> <Codename> (<stability>)". The values come from
// client-core version.gen.ts, which tools/version/check.py generates from the repo VERSION. vite.config.ts sets the line
// at build time (define __CERBERUS_VERSION__). Nothing is fetched at run time.
import { CERBERUS_CODENAME, CERBERUS_STABILITY, CERBERUS_VERSION } from "../../client-core/src/version.gen";

export const CERBERUS_RELEASE_LINE = `Cerberus ${CERBERUS_VERSION} ${CERBERUS_CODENAME} (${CERBERUS_STABILITY})`;
