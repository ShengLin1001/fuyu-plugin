import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { claudeExe } from "./launch.ts";
import { httpConfig, object, RECIPES, validName, type Recipe } from "./model.ts";

export type Config = Record<string, unknown>;
export type Servers = Record<string, Config>;
export type ClaudeConfig = { read(): Promise<Servers>; remove(name: string): Promise<void>; add(name: string, value: Config): Promise<void> };

export function parseServers(text: string): Servers {
  const data: unknown = JSON.parse(text.replace(/^﻿/, ""));
  if (!object(data) || (data.mcpServers !== undefined && !object(data.mcpServers))) throw new Error("Invalid Claude configuration");
  return Object.fromEntries(Object.entries(data.mcpServers ?? {}).flatMap(([key, value]) => validName(key) && object(value) ? [[key, value] as const] : []));
}

export function claudeConfig(signal: AbortSignal): ClaudeConfig {
  const path = process.env.CLAUDE_CONFIG_DIR ? join(process.env.CLAUDE_CONFIG_DIR, ".claude.json") : join(homedir(), ".claude.json");
  async function call(args: string[], json?: Config) {
    if (process.env.CLAUDECODE) throw new Error("Manage shared servers from Fuyu outside a Claude Code session");
    const exe = await claudeExe();
    if (!exe || signal.aborted) throw new Error("Claude CLI unavailable");
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(exe, ["mcp", ...args], { signal: deadline, windowsHide: true, cwd: homedir(), stdio: ["pipe", "ignore", "ignore"] });
      child.on("error", () => reject(new Error("Claude CLI unavailable")));
      child.on("close", (code) => code === 0 ? resolve() : reject(new Error("Claude CLI operation failed")));
      child.stdin.on("error", () => {});
      child.stdin.end(json === undefined ? undefined : JSON.stringify(json) + "\n");
    });
  }
  return {
    async read() {
      const text = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return "{}";
        throw new Error("Claude configuration unavailable");
      });
      return parseServers(text);
    },
    remove(name) { return call(["remove", "-s", "user", "--", name]); },
    add(name, value) { return call(["add-json", "-s", "user", "--", name, "-"], value); },
  };
}

export function isOriginal(current: Config | undefined, backup: Config) {
  if (current === undefined) return false;
  const normalize = (item: Config) => ({ ...item, type: item.type ?? "stdio", args: item.args ?? [], env: item.env ?? {} });
  return isDeepStrictEqual(normalize(current), normalize(backup));
}

export function isOurs(current: Config | undefined, recipe: Recipe) {
  return current !== undefined && isDeepStrictEqual(current, httpConfig(recipe));
}

export function matchRecipeEndpoint(current: Config | undefined): Recipe | null {
  for (const recipe of Object.keys(RECIPES) as Recipe[]) {
    if (isOurs(current, recipe)) return recipe;
  }
  return null;
}

export async function switchToHttp(cfg: ClaudeConfig, name: string, backup: Config, recipe: Recipe) {
  const servers = await cfg.read();
  if (!Object.hasOwn(servers, name) || !isOriginal(servers[name], backup)) throw new Error("Configuration changed");
  await cfg.remove(name);
  if (Object.hasOwn(await cfg.read(), name)) throw new Error("Configuration changed");
  await cfg.add(name, httpConfig(recipe));
  if (!isOurs((await cfg.read())[name], recipe)) throw new Error("HTTP configuration not verified");
}

export async function restore(cfg: ClaudeConfig, name: string, backup: Config, recipe: Recipe) {
  const servers = await cfg.read();
  const current = Object.hasOwn(servers, name) ? servers[name] : undefined;
  if (isOriginal(current, backup)) return true;
  if (current && !isOurs(current, recipe)) return false;
  if (current) await cfg.remove(name);
  if (Object.hasOwn(await cfg.read(), name)) return false;
  await cfg.add(name, backup);
  return isOriginal((await cfg.read())[name], backup);
}
