import { execFile, spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Context } from "fuyu-plugin";
import { RECIPES } from "./model.ts";
import type { Launch } from "./launch.ts";

const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
const powershell = join(system32, "WindowsPowerShell", "v1.0", "powershell.exe");
const processQuery = [
  "Get-CimInstance -ClassName Win32_Process -Property ProcessId,ParentProcessId,CreationDate",
  "| ForEach-Object {",
  "$c = if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('yyyyMMddHHmmssffffff') } else { '' };",
  "'{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, $c",
  "}",
].join(" ");

export type Listener = { address: string; port: number; pid: number };
export type ProcessInfo = { pid: number; ppid: number; createdAt?: string };
export type Running = { ready(): Promise<boolean>; stop(): void; alive(): boolean };

const isLoopback = (address: string) => address === "127.0.0.1" || address === "[::1]";

export function parseListeners(text: string): Listener[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const [proto, local, remote, state, pid] = line.trim().split(/\s+/);
    const address = local?.match(/^(.*):(\d+)$/);
    if (proto !== "TCP" || !address || !/^(?:0\.0\.0\.0|\[::\]):0$/.test(remote) || state?.toUpperCase() !== "LISTENING" || !/^[1-9]\d*$/.test(pid ?? "")) return [];
    return [{ address: address[1], port: Number(address[2]), pid: Number(pid) }];
  });
}

export function parseProcesses(text: string): ProcessInfo[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const [pidText, ppidText, createdAt] = line.trim().split(/\s+/);
    if (!/^[1-9]\d*$/.test(pidText ?? "") || !/^\d+$/.test(ppidText ?? "")) return [];
    const created = createdAt && /^\d{20}$/.test(createdAt) ? createdAt : undefined;
    return [{ pid: Number(pidText), ppid: Number(ppidText), createdAt: created }];
  });
}

export function listListeners(signal: AbortSignal): Promise<Listener[]> {
  return new Promise((resolve, reject) => {
    execFile(join(system32, "netstat.exe"), ["-ano"], { windowsHide: true, timeout: 5_000, signal }, (error, output) => {
      if (error) reject(new Error("Could not inspect listener"));
      else resolve(parseListeners(output));
    });
  });
}

export function listProcesses(signal: AbortSignal): Promise<ProcessInfo[]> {
  return new Promise((resolve, reject) => {
    execFile(powershell, ["-NoProfile", "-NonInteractive", "-Command", processQuery], { windowsHide: true, timeout: 10_000, maxBuffer: 4 * 1024 * 1024, signal }, (error, output) => {
      if (error) reject(new Error("Could not inspect process tree"));
      else resolve(parseProcesses(output));
    });
  });
}

export function processTreePids(rootPid: number, procs: ProcessInfo[]): Set<number> {
  const tree = new Set<number>([rootPid]);
  const byPid = new Map<number, ProcessInfo>();
  for (const proc of procs) byPid.set(proc.pid, proc);
  if (!byPid.has(rootPid)) return tree;
  function isDescendant(pid: number): boolean {
    const seen = new Set<number>();
    let cur = byPid.get(pid);
    while (cur) {
      if (cur.pid === rootPid) return true;
      if (seen.has(cur.pid)) return false;
      seen.add(cur.pid);
      if (cur.ppid <= 0 || cur.ppid === cur.pid) return false;
      const parent = byPid.get(cur.ppid);
      if (!parent) return false;
      if (cur.createdAt && parent.createdAt && cur.createdAt < parent.createdAt) return false;
      cur = parent;
    }
    return false;
  }
  for (const proc of procs) {
    if (isDescendant(proc.pid)) tree.add(proc.pid);
  }
  return tree;
}

export function ownsListener(rows: Listener[], port: number, rootPid: number, procs: ProcessInfo[] = []) {
  const tree = processTreePids(rootPid, procs);
  const onPort = rows.filter((row) => row.port === port);
  if (onPort.length === 0 || !onPort.every((row) => tree.has(row.pid) && isLoopback(row.address))) return false;
  const mine = rows.filter((row) => tree.has(row.pid));
  return mine.some((row) => row.port === port && row.address === "127.0.0.1") && mine.every((row) => isLoopback(row.address));
}

function killTree(pid: number, fallback?: () => void) {
  execFile(join(system32, "taskkill.exe"), ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 5_000 }, (error) => {
    if (error && fallback) fallback();
  });
}

export async function startServer(ctx: Pick<Context, "sleep">, launch: Launch, signal: AbortSignal, port = RECIPES[launch.recipe].port): Promise<Running> {
  if ((await listListeners(signal)).some((item) => item.port === port)) throw new Error("Loopback port is already in use");
  signal.throwIfAborted();
  const child = spawn(launch.exe, launch.args, { cwd: homedir(), windowsHide: true, env: launch.env, stdio: "ignore" });
  let exited = false;
  let stopped = false;
  const tracked = new Map<number, string>();
  function stop() {
    if (stopped) return;
    stopped = true;
    const launcherAlive = child.pid !== undefined && child.exitCode === null && child.signalCode === null;
    if (launcherAlive && child.pid !== undefined) {
      killTree(child.pid, () => { if (child.exitCode === null) child.kill(); });
      return;
    }
    if (tracked.size > 0) {
      const snapshot = new Map(tracked);
      void listProcesses(AbortSignal.timeout(5_000)).then((procs) => {
        for (const proc of procs) {
          const expected = snapshot.get(proc.pid);
          if (expected && proc.createdAt === expected) killTree(proc.pid);
        }
      }, () => {});
    }
  }
  child.on("error", () => { exited = true; });
  child.on("exit", () => { exited = true; });
  async function ready() {
    if (stopped || exited || child.pid === undefined) return false;
    const rows = await listListeners(signal);
    const onPort = rows.filter((row) => row.port === port);
    if (onPort.length === 0) return false;
    if (onPort.every((row) => row.pid === child.pid)) return ownsListener(rows, port, child.pid);
    const procs = await listProcesses(signal);
    const tree = processTreePids(child.pid, procs);
    for (const proc of procs) {
      if (proc.pid !== child.pid && tree.has(proc.pid) && proc.createdAt) tracked.set(proc.pid, proc.createdAt);
    }
    return ownsListener(rows, port, child.pid, procs);
  }
  const service = {
    ready,
    stop,
    alive: () => !stopped && !exited && child.exitCode === null && child.signalCode === null,
  };
  try {
    for (let i = 0; i < 30 && service.alive() && !signal.aborted; i++) {
      if (await service.ready()) return service;
      await ctx.sleep(1_000);
    }
    throw new Error("No owned loopback listener");
  } catch (error) {
    stop();
    throw error;
  }
}
