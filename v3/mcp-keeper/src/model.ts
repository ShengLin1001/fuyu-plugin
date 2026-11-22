export const TITLE = { "zh-CN": "MCP 常驻", en: "MCP keeper" };
export const TOPIC = "servers";
export const RECIPES = {
  playwright: { port: 8931, package: "@playwright/mcp" },
  "windows-mcp": { port: 8932, package: null },
  "mobile-mcp": { port: 8933, package: "@mobilenext/mobile-mcp" },
} as const;
export type Recipe = keyof typeof RECIPES;
export type RowState = "available" | "unsupported" | "running" | "retry" | "changed" | "error" | "legacy" | "external";
export type Row = { name: string; recipe: Recipe | null; managed: boolean; state: RowState; listening?: boolean };
export type State = { rows: Row[]; available: boolean; busy: boolean; revision: number };
export const INITIAL: State = { rows: [], available: true, busy: false, revision: 0 };
export const endpoint = (recipe: Recipe) => `http://127.0.0.1:${RECIPES[recipe].port}/mcp`;
export const httpConfig = (recipe: Recipe) => ({ type: "http", url: endpoint(recipe) });
export const retryDelay = (failures: number) => Math.min(60_000, 5_000 * 2 ** Math.max(0, Math.min(failures - 1, 4)));
export const validName = (name: unknown): name is string => typeof name === "string" && /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/.test(name);
export function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
