import { useCallback, useState } from "react";

import { applyPref, readPref, writePref, type ThemePref } from "@/lib/theme";

/** The theme choice. Setting it saves it and puts it on <html> at once. */
export function useTheme(): [ThemePref, (pref: ThemePref) => void] {
  const [pref, setPref] = useState<ThemePref>(readPref);
  const choose = useCallback((next: ThemePref) => {
    writePref(next);
    applyPref(next);
    setPref(next);
  }, []);
  return [pref, choose];
}
