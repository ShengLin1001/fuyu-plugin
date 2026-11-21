import { constants } from "node:fs";
import { access, readFile, readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { RECIPES, object, type Recipe } from "./model.ts";

export type Launch = { recipe: Recipe; exe: string; args: string[]; env: NodeJS.ProcessEnv };
type Target = { recipe: Recipe; command: string; args: string[]; version?: string };

export function identify(config: unknown): Target | null {
  if (!object(config) || (config.type !== undefined && config.type !== "stdio") || config.url !== undefined || typeof config.command !== "string") return null;
  const args = config.args === undefined ? [] : config.args;
  if (!Array.isArray(args) || !args.every((arg): arg is string => typeof arg === "string" && !arg.includes("\0"))) return null;
  let words = [config.command, ...args];
  const leaf = () => basename(words[0] ?? "").toLowerCase();
  if (/^cmd(?:\.exe)?$/.test(leaf()) && /^\/c$/i.test(words[1])) words = words.slice(2);
  if (/^windows-mcp(?:\.exe)?$/.test(leaf())) return { recipe: "windows-mcp", command: words[0], args: words.slice(1) };
  if (!/^npx(?:\.cmd|\.exe)?$/.test(leaf())) return null;
  const at = /^(-y|--yes)$/.test(words[1]) ? 2 : 1;
  const word = words[at] ?? "";
  for (const recipe of ["playwright", "mobile-mcp"] as const) {
    const pkg = RECIPES[recipe].package;
    if (word !== pkg && !word.startsWith(pkg + "@")) continue;
    const version = word === pkg ? undefined : word.slice(pkg.length + 1);
    if (version !== undefined && version !== "latest" && !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) return null;
    return { recipe, command: words[0], args: words.slice(at + 1), version };
  }
  return null;
}

export async function nativeExe(command: string, paths = (process.env.PATH ?? "").split(";")) {
  const exe = command.toLowerCase().endsWith(".exe") ? command : `${command}.exe`;
  const candidates = isAbsolute(exe) ? [exe] : exe === basename(exe) ? paths.filter(isAbsolute).map((dir) => join(dir, exe)) : [];
  for (const path of candidates) {
    try { await access(path, constants.F_OK); return await realpath(path); } catch { continue; }
  }
  return null;
}

export async function claudeExe() {
  return await nativeExe(join(homedir(), ".local", "bin", "claude.exe")) ?? nativeExe("claude.exe");
}

const orderedVersion = new Intl.Collator("en", { numeric: true });
export async function npmEntry(pkg: string, version: string | undefined, roots: string[]) {
  const entries: { version: string; entry: string }[] = [];
  for (const root of roots) {
    try {
      const dir = resolve(root, "node_modules", pkg);
      const info: unknown = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
      if (!object(info) || info.name !== pkg || typeof info.version !== "string" || (version && version !== "latest" && version !== info.version)) continue;
      const bin: unknown = object(info.bin) ? info.bin[pkg.split("/").at(-1)!] ?? Object.values(info.bin)[0] : info.bin;
      if (typeof bin !== "string" || !/\.(mjs|cjs|js)$/i.test(bin)) continue;
      const entry = await realpath(resolve(dir, bin));
      const rel = relative(await realpath(dir), entry);
      if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) continue;
      entries.push({ version: info.version, entry });
    } catch { continue; }
  }
  return entries.sort((a, b) => orderedVersion.compare(b.version, a.version))[0]?.entry ?? null;
}

async function roots() {
  const cache = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "npm-cache", "_npx");
  const cached = await readdir(cache, { withFileTypes: true }).catch(() => []);
  return [join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "npm"), ...cached.filter((entry) => entry.isDirectory()).map((entry) => join(cache, entry.name))];
}

export function httpArgs(target: Target) {
  const { recipe, args } = target;
  const port = String(RECIPES[recipe].port);
  if (args.some((word) => word === "--" || /^--(?:host|port|listen|transport|config)(?:=|$)/i.test(word) || /^-[^-]/.test(word))) return null;
  switch (recipe) {
    case "playwright": return [...args, "--host", "127.0.0.1", "--port", port];
    case "mobile-mcp": return [...args, "--listen", `127.0.0.1:${port}`];
    case "windows-mcp": return ["serve", ...args.filter((word, i) => word !== "serve" || i !== 0), "--transport", "streamable-http", "--host", "127.0.0.1", "--port", port];
  }
}

export async function launchFor(config: Record<string, unknown>): Promise<Launch | null> {
  const target = identify(config);
  if (!target) return null;
  const args = httpArgs(target);
  if (!args) return null;
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (/^(path|pathext|systemroot|windir|comspec|temp|tmp|userprofile|homedrive|homepath|appdata|localappdata|programdata|programfiles(?:\(x86\))?|systemdrive|username|userdomain|number_of_processors|processor_architecture)$/i.test(name)) env[name] = value;
  }
  if (config.env !== undefined && !object(config.env)) return null;
  for (const [key, value] of Object.entries(config.env ?? {})) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || typeof value !== "string" || value.includes("\0") || /^node_(options|path)$/i.test(key)) return null;
    for (const existing of Object.keys(env)) if (existing.toLowerCase() === key.toLowerCase()) delete env[existing];
    env[key] = value;
  }
  const pkg = RECIPES[target.recipe].package;
  if (!pkg) {
    const exe = await nativeExe(target.command);
    return exe ? { recipe: target.recipe, exe, args, env } : null;
  }
  const [entry, exe] = await Promise.all([npmEntry(pkg, target.version, await roots()), nativeExe("node.exe")]);
  return entry && exe ? { recipe: target.recipe, exe, args: [entry, ...args], env } : null;
}
