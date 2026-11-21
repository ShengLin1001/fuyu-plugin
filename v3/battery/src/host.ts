/// <reference types="node" />
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { win32 } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { Context } from "fuyu-plugin";
import { METHODS, TOPIC, parseReadings, type BatteryState, type Readings } from "./model.ts";

export const name = "@shenglin1001/battery";
export const inject = ["clients"];

const POLL_MS = 20_000;
const TIMEOUT_MS = 15_000;
const SCRIPT = fileURLToPath(new URL("../assets/read-battery.ps1", import.meta.url));

function startReader(log: ReturnType<Context["logger"]>) {
  const windows = process.env.SystemRoot;
  if (process.platform !== "win32" || !windows || !win32.isAbsolute(windows)) throw new Error("Windows PowerShell is unavailable");
  const executable = win32.join(windows, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const child = spawn(executable, ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", SCRIPT], { windowsHide: true });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  child.on("error", (error) => { log.warn(error.message); lines.close(); });
  child.on("close", () => lines.close());
  child.stdin.on("error", () => lines.close());
  child.stderr.setEncoding("utf8").on("data", (message: string) => log.warn(message.trim()));
  return { child, lines, replies: lines[Symbol.asyncIterator]() };
}

function stopReader(child: ChildProcessWithoutNullStreams) {
  child.stdin.end();
  child.kill();
}

export function apply(ctx: Context) {
  const log = ctx.logger("battery");
  let reader: ReturnType<typeof startReader> | undefined;
  let pending: Promise<BatteryState> | undefined;
  let disposed = false;
  let state: BatteryState = { readings: null, failed: false, revision: 0 };

  const stop = () => {
    if (!reader) return;
    reader.lines.close();
    stopReader(reader.child);
    reader = undefined;
  };

  async function read(): Promise<Readings> {
    reader ??= startReader(log);
    const current = reader;
    const cancel = ctx.setTimeout(stop, TIMEOUT_MS);
    try {
      current.child.stdin.write("read\n");
      const reply = await current.replies.next();
      if (reply.done) throw new Error("Windows battery reader exited or timed out");
      return parseReadings(reply.value);
    } finally {
      await cancel();
    }
  }

  function update(readings: Readings | null, failed: boolean) {
    if (!disposed && (state.failed !== failed || JSON.stringify(readings) !== JSON.stringify(state.readings))) {
      state = { readings, failed, revision: state.revision + 1 };
      ctx.clients.publish(TOPIC, state);
    }
    return state;
  }

  function refresh(): Promise<BatteryState> {
    pending ??= read().then((readings) => update(readings, false), (error: unknown) => {
      stop();
      if (!disposed && !state.failed) log.warn(error);
      return update(state.readings, true);
    }).finally(() => { pending = undefined; });
    return pending;
  }

  ctx.effect(() => () => { disposed = true; stop(); }, "battery reader");
  ctx.clients.handle(METHODS.get, () => pending ?? state);
  ctx.clients.handle(METHODS.refresh, refresh);
  ctx.setInterval(() => { void refresh(); }, POLL_MS);
  void refresh();
}
