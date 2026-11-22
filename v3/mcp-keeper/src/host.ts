import type { Context } from "fuyu-plugin";
import { secretsV1 } from "./secrets.ts";
import { claudeConfig, isOriginal, isOurs, matchRecipeEndpoint, restore, switchToHttp, type Config, type Servers } from "./claude-config.ts";
import { identify, launchFor, type Launch } from "./launch.ts";
import { INITIAL, RECIPES, TOPIC, object, retryDelay, validName, type Recipe, type Row, type State } from "./model.ts";
import { listListeners, startServer, type Running } from "./server.ts";

export function classifyUnmanaged(name: string, current: Config, launch: Launch | null, failed: boolean, listeningPorts: ReadonlySet<number>): Row {
  if (current.url !== undefined || (current.type && current.type !== "stdio")) {
    const legacyRecipe = matchRecipeEndpoint(current);
    if (legacyRecipe) {
      return { name, recipe: legacyRecipe, managed: false, state: "legacy", listening: listeningPorts.has(RECIPES[legacyRecipe].port) };
    }
    return { name, recipe: null, managed: false, state: "external" };
  }
  return { name, recipe: launch?.recipe ?? identify(current)?.recipe ?? null, managed: false, state: launch ? (failed ? "error" : "available") : "unsupported" };
}

type Saved = { original: Config; recipe: Recipe; phase: "switching" | "managed" | "restoring" };
type Entry = { running?: Running; attempts: number; nextAt: number };
const key = (name: string) => `mcp.${name}`;
const selectable = (name: unknown): name is string => validName(name) && name.length <= 60;
const get = (servers: Servers, name: string) => Object.hasOwn(servers, name) ? servers[name] : undefined;

function parseSaved(value: string | null): Saved | null {
  const parsed: unknown = value === null ? null : JSON.parse(value);
  if (!object(parsed) || !object(parsed.original) || typeof parsed.recipe !== "string" || !Object.hasOwn(RECIPES, parsed.recipe) ||
      (parsed.phase !== "switching" && parsed.phase !== "managed" && parsed.phase !== "restoring")) return null;
  if (identify(parsed.original)?.recipe !== parsed.recipe) return null;
  return { original: parsed.original, recipe: parsed.recipe as Recipe, phase: parsed.phase };
}

export const inject = ["clients", "secrets/v1"];

export function apply(ctx: Context) {
  const secrets = ctx.services.get(secretsV1);
  const stop = new AbortController();
  const claude = claudeConfig(stop.signal);
  const entries = new Map<string, Entry>();
  const failures = new Set<string>();
  let locked = false;
  let state: State = INITIAL;
  ctx.effect(() => () => {
    stop.abort();
    for (const entry of entries.values()) entry.running?.stop();
    entries.clear();
  });
  function publish(rows: Row[], available = true, busy = state.busy) {
    if (stop.signal.aborted) return;
    state = { rows, available, busy, revision: state.revision + 1 };
    ctx.clients.publish(TOPIC, state);
  }
  const load = async (name: string) => parseSaved((await secrets.get({ name: key(name) })).value);
  const save = (name: string, value: Saved) => secrets.set({ name: key(name), value: JSON.stringify(value) });
  function stopEntry(name: string) {
    entries.get(name)?.running?.stop();
    entries.delete(name);
  }
  async function recover(name: string, saved: Saved) {
    if (!await restore(claude, name, saved.original, saved.recipe)) return false;
    await secrets.remove({ name: key(name) });
    stopEntry(name);
    return true;
  }
  async function ensure(name: string, saved: Saved) {
    const prior = entries.get(name);
    if (prior?.running && await prior.running.ready().catch(() => false)) return;
    if (prior && prior.nextAt > Date.now()) return;
    prior?.running?.stop();
    try {
      const launch = await launchFor(saved.original);
      if (!launch || launch.recipe !== saved.recipe) throw new Error("Local installation no longer available");
      const running = await startServer(ctx, launch, stop.signal);
      if (stop.signal.aborted) running.stop();
      else entries.set(name, { running, attempts: 0, nextAt: 0 });
    } catch {
      if (stop.signal.aborted) return;
      const attempts = (prior?.attempts ?? 0) + 1;
      entries.set(name, { attempts, nextAt: Date.now() + retryDelay(attempts) });
    }
  }
  async function present() {
    let servers = await claude.read();
    const names = (await secrets.list()).names.filter((id) => id.startsWith("mcp.") && selectable(id.slice(4))).map((id) => id.slice(4));
    const hasUnmanagedLegacy = Object.entries(servers).some(([name, cfg]) => !names.includes(name) && matchRecipeEndpoint(cfg) !== null);
    const listeningPorts = hasUnmanagedLegacy
      ? new Set((await listListeners(stop.signal).catch(() => [])).filter((row) => row.address === "127.0.0.1" || row.address === "[::1]").map((row) => row.port))
      : new Set<number>();
    const rows = await Promise.all([...new Set([...Object.keys(servers), ...names])].sort().map(async (name): Promise<Row | null> => {
      const saved = names.includes(name) ? await load(name) : null;
      let current = get(servers, name);
      if (saved) {
        if (saved.phase === "switching" && isOurs(current, saved.recipe)) {
          await save(name, { ...saved, phase: "managed" });
          saved.phase = "managed";
        }
        if (saved.phase !== "managed") {
          if (!await recover(name, saved).catch(() => false)) return { name, recipe: saved.recipe, managed: true, state: "changed" };
          current = get(await claude.read(), name);
        } else if (!isOurs(current, saved.recipe)) {
          stopEntry(name);
          return { name, recipe: saved.recipe, managed: true, state: "changed" };
        } else {
          await ensure(name, saved);
          return { name, recipe: saved.recipe, managed: true, state: failures.has(name) ? "error" : entries.get(name)?.running?.alive() ? "running" : "retry" };
        }
      }
      if (!current) return null;
      const isHttp = current.url !== undefined || Boolean(current.type && current.type !== "stdio");
      const launch = !isHttp && selectable(name) ? await launchFor(current) : null;
      return classifyUnmanaged(name, current, launch, failures.has(name), listeningPorts);
    }));
    servers = await claude.read();
    publish(rows.filter((row): row is Row => row !== null).filter((row) => names.includes(row.name) || Object.hasOwn(servers, row.name)));
  }
  async function enable(name: string) {
    if (await load(name)) throw new Error("Already managed");
    const original = get(await claude.read(), name);
    const launch = original && await launchFor(original);
    if (!original || !launch) throw new Error("Local server unavailable");
    const running = await startServer(ctx, launch, stop.signal);
    entries.set(name, { running, attempts: 0, nextAt: 0 });
    const saved: Saved = { original, recipe: launch.recipe, phase: "switching" };
    try {
      stop.signal.throwIfAborted();
      await save(name, saved);
      if (!await running.ready()) throw new Error("Server stopped before switching");
      await switchToHttp(claude, name, original, launch.recipe);
      await save(name, { ...saved, phase: "managed" });
    } catch (error) {
      stopEntry(name);
      const journal = await load(name).catch(() => null);
      if (journal) await recover(name, journal).catch(() => false);
      throw error;
    }
  }
  async function act(action: string, name: string) {
    failures.delete(name);
    if (action === "enable") return enable(name);
    const saved = await load(name);
    if (!saved) return;
    if (action === "restore") {
      await save(name, { ...saved, phase: "restoring" });
      if (!await recover(name, saved)) throw new Error("Configuration was changed outside the plugin");
    } else if (action === "restart" && saved.phase === "managed" && isOurs(get(await claude.read(), name), saved.recipe)) {
      stopEntry(name);
    } else if (action === "forget") {
      const current = get(await claude.read(), name);
      if (!current || (!isOriginal(current, saved.original) && isOurs(current, saved.recipe))) throw new Error("Restore before discarding backup");
      await secrets.remove({ name: key(name) });
      stopEntry(name);
    }
  }
  async function update(action?: string, name?: string) {
    if (stop.signal.aborted || locked) return state;
    locked = true;
    publish(state.rows, state.available, true);
    try {
      if (action && name) {
        try { await act(action, name); } catch { failures.add(name); }
      }
      await present();
    } catch { publish(state.rows, false); }
    finally { locked = false; if (state.busy) publish(state.rows, state.available, false); }
    return state;
  }
  ctx.clients.handle("get", () => state);
  ctx.clients.handle("refresh", () => { void update(); return state; });
  for (const action of ["enable", "restore", "restart", "forget"]) {
    ctx.clients.handle(action, (params, caller) => {
      if (caller.window !== "island" || !selectable(params?.name)) throw new Error("Invalid action");
      if (locked) throw new Error("Busy");
      void update(action, params.name);
      return state;
    });
  }
  ctx.setInterval(() => { void update(); }, 5_000);
  void update();
}
