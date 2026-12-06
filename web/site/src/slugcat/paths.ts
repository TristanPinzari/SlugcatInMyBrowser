/**
 * Prefix for files fetched at runtime from public/ (the .NET runtime, atlases,
 * config.json). Empty locally; "/<repo-name>" on GitHub Pages (next.config.ts).
 */
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

/** URL of a file in public/, e.g. asset("/config.json"). */
export function asset(path: string): string {
  return BASE_PATH + path;
}
