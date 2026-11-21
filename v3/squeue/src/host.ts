import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Context } from "fuyu-plugin";
import { agentsV1 } from "fuyu-plugin/services";
import { INITIAL, TOPIC, nextPoll, sshArgs, type Source, type State } from "./queue.ts";
import { execute, query, runningWsl, sshExe, wslExe } from "./query.ts";

type Target = { id: string; label: string; argv: string[]; exe: string; local: boolean };
type Poll = { target: Target; abort: AbortController; state: Source | null; due: number; failures: number; pending: boolean };

export const inject = { clients: null, "agents/v1": { required: false } };

export function apply(ctx: Context) {
  const agents = ctx.services.get(agentsV1);
  const quit = new AbortController();
  ctx.effect(() => () => quit.abort());
  let state: State = INITIAL;
  let polls = new Map<string, Poll>();
  let nextDiscovery = 0;
  let discovery: Promise<void> | null = null;
  function publish(patch: Partial<State> = {}) {
    if (quit.signal.aborted) return;
    state = { ...state, ...patch, sources: [...polls.values()].flatMap(({ state }) => state ? [state] : []), revision: state.revision + 1 };
    ctx.clients.publish(TOPIC, state);
  }
  async function remoteTargets(): Promise<Target[]> {
    const { hosts } = await agents.remoteHosts();
    if (!hosts.length) return [];
    const file = resolve(ctx.dataDir, "../../../..", "agent-remote-hosts.json");
    const config = JSON.parse(await readFile(file, "utf8")) as { hosts: string[]; custom?: unknown[] };
    if (!Array.isArray(config.hosts) || (config.custom != null && !Array.isArray(config.custom))) throw new Error("Invalid host configuration");
    const selected = new Set(hosts.map(({ host }) => host));
    return [...new Set(config.hosts)].filter((name) => selected.has(name)).slice(0, 8).map((name) => {
      const custom = config.custom?.find((item) => item && typeof item === "object" && "name" in item && item.name === name);
      return { id: `ssh:${name}`, label: name, argv: sshArgs(name, custom), exe: sshExe, local: false };
    });
  }
  async function discover() {
    const [local, remote] = await Promise.allSettled([runningWsl(execute, quit.signal), remoteTargets()]);
    if (quit.signal.aborted) return;
    const targets = remote.status === "fulfilled" ? remote.value : [];
    if (local.status === "fulfilled" && local.value) targets.unshift({ id: "wsl", label: `WSL · ${local.value}`, argv: ["-d", local.value, "-e", "sh", "-l", "-s"], exe: wslExe, local: true });
    const next = new Map<string, Poll>();
    for (const target of targets) {
      const old = polls.get(target.id);
      const same = old && JSON.stringify(old.target.argv) === JSON.stringify(target.argv);
      next.set(target.id, same && !old.abort.signal.aborted ? old : { target, abort: new AbortController(), state: same ? old.state : null, due: 0, failures: 0, pending: false });
    }
    if (remote.status === "rejected") {
      for (const [id, old] of polls) {
        if (old.target.local) continue;
        old.abort.abort();
        if (old.state) next.set(id, { ...old, pending: false, state: { ...old.state, error: "query", failedSince: old.state.failedSince || Date.now() } });
      }
    }
    for (const [id, old] of polls) if (next.get(id) !== old) old.abort.abort();
    polls = next;
    nextDiscovery = Date.now() + 10_000;
    publish({ hostsUnavailable: remote.status === "rejected", loading: false });
  }
  async function poll(p: Poll) {
    p.pending = true;
    const { id, label, exe, argv, local } = p.target;
    const signal = AbortSignal.any([quit.signal, p.abort.signal]);
    const result = await query(execute, exe, argv, local, signal).catch(() => ({ kind: "error", error: "query" }) as const);
    p.pending = false;
    if (signal.aborted) return;
    const now = Date.now();
    if (result.kind === "ok") {
      p.failures = 0;
      p.state = { id, label, jobs: result.jobs, checkedAt: now, failedSince: 0, error: null };
    } else if (result.kind === "skip") {
      p.failures = 0;
      p.state = null;
    } else {
      p.failures++;
      p.state = { id, label, jobs: p.state?.jobs ?? null, checkedAt: p.state?.checkedAt ?? 0, failedSince: p.state?.failedSince || now, error: result.error };
    }
    p.due = nextPoll(now, p.failures);
    if (p.failures > 99) p.failures = 0;
    publish();
  }
  async function tick() {
    if (Date.now() >= nextDiscovery && !discovery) discovery = discover().finally(() => { discovery = null; });
    await discovery;
    if (quit.signal.aborted) return;
    for (const p of polls.values()) if (!p.pending && !p.abort.signal.aborted && Date.now() >= p.due) void poll(p);
  }
  ctx.clients.handle("get", () => state);
  ctx.clients.handle("refresh", () => {
    nextDiscovery = 0;
    for (const p of polls.values()) p.due = 0;
    void tick();
    return state;
  });
  ctx.setInterval(() => { void tick(); }, 1_000);
  void tick();
}
