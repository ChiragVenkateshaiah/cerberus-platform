// Types for check-bundle-size.mjs, so src/bundle-size.test.ts type-checks. The script is plain JavaScript.
export interface AssetSize {
  file: string;
  kind: "js" | "css";
  bytes: number;
}

export const ENTRY_BUDGET_BYTES: number;
export const JS_BUDGET_BYTES: number;
export const CSS_BUDGET_BYTES: number;
export function isShipped(relPath: string): boolean;
export function collectSizes(distDir: string): AssetSize[];
export function findEntry(distDir: string): string | null;
export function checkBudget(sizes: AssetSize[], budgets?: { js: number; css: number; entry?: number }, entryFile?: string | null): string[];
