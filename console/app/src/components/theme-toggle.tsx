import { useTheme } from "@/hooks/use-theme";
import { PREFS, type ThemePref } from "@/lib/theme";
import { cn } from "@/lib/utils";

const LABEL: Record<ThemePref, string> = { light: "Light", dark: "Dark", system: "System" };

// Three buttons in one group: Light, Dark, System. The pressed one is a raised, filled segment
// and has aria-pressed, so a screen reader and a plain look both tell which one is on.
export function ThemeToggle() {
  const [pref, choose] = useTheme();
  return (
    <div
      role="group"
      aria-label="Theme"
      className="inline-flex rounded-lg border border-border bg-secondary p-0.5"
    >
      {PREFS.map((p) => (
        <button
          key={p}
          type="button"
          aria-pressed={pref === p}
          onClick={() => choose(p)}
          className={cn(
            "h-8 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground active:bg-accent",
            "aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-card",
          )}
        >
          {LABEL[p]}
        </button>
      ))}
    </div>
  );
}
