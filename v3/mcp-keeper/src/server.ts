import { execFile, spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Context } from "fuyu-plugin";
import { RECIPES } from "./model.ts";
import type { Launch } from "./launch.ts";

const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
export type Listener = { address: string; port: number; pid: number };
export type Running = { ready(): Promise<boolean>; stop(): void; alive(): boolean };
export function parseListeners(text: string): Listener[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const [proto, local, remote, state, pid] = line.trim().split(/\s+/);
    const address = local?.match(/^(.*):(\d+)$/);
    if (proto !== "TCP" || !address || !/^(?:0\.0\.0\.0|\[::\]):0$/.test(remote) || state === undefined || !/^\d+$/.test(pid ?? "")) return [];
    return [{ address: address[1], port: Number(address[2]), pid: Number(pid) }];
  });
}

function listeners(signal: AbortSignal): Promise<Listener[]> {
  return new Promise((resolve, reject) => {
    execFile(join(system32, "netstat.exe"), ["-ano"], { windowsHide: true, timeout: 5_000, signal }, (error, output) => {
      if (error) reject(new Error("Could not inspect listener"));
      else resolve(parseListeners(output));
    });
  });
}

export function ownsListener(rows: Listener[], port: number, pid: number) {
  const mine = rows.filter((row) => row.pid === pid);
  return mine.some((row) => row.port === port && row.address === "127.0.0.1") && mine.every((row) => row.address === "127.0.0.1" || row.address === "[::1]");
}

export async function startServer(ctx: Pick<Context, "sleep">, launch: Launch, signal: AbortSignal, port = RECIPES[launch.recipe].port): Promise<Running> {
  if ((await listeners(signal)).some((item) => item.port === port)) throw new Error("Loopback port is already in use");
  signal.throwIfAborted();
  const child = spawn(launch.exe, launch.args, { cwd: homedir(), windowsHide: true, env: launch.env, stdio: "ignore" });
  let exited = false;
  function stop() {
    if (exited) return;
    exited = true;
    if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
      execFile(join(system32, "taskkill.exe"), ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 5_000 }, (error) => { if (error && child.exitCode === null) child.kill(); });
    }
  }
  child.on("error", () => { exited = true; });
  child.on("exit", () => { exited = true; });
  const service = {
    ready: async () => !exited && child.pid !== undefined && ownsListener(await listeners(signal), port, child.pid),
    stop,
    alive: () => !exited && child.exitCode === null && child.signalCode === null,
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
