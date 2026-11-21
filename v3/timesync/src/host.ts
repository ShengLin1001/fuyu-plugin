import { execFile } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Context } from "fuyu-plugin";
import { messagesV1 } from "fuyu-plugin/services";
import { INITIAL, TOPIC, needsSync, type Action, type Settings, type State, type Windows } from "./model.ts";
import { measureOffset } from "./ntp.ts";

const HOUR = 3_600_000;
const POLL_MS = 300_000;
const RETRY_MS = 15_000;
const script = fileURLToPath(new URL("../assets/windows.ps1", import.meta.url));

export const inject = ["clients", "commands", "config", "messages/v1"];

export function apply(ctx: Context) {
  const notices = ctx.services.get(messagesV1);
  const stop = new AbortController();
  ctx.effect(() => () => stop.abort());
  let state = INITIAL;
  let running: Promise<State> | null = null;
  let due = 0;
  let retries = 0;
  let lastTick = Date.now();
  const lastNotice = new Map<string, number>();
  const settings = () => ctx.config.get<Settings>();
  const publish = (patch: Partial<State>) => {
    state = { ...state, ...patch, revision: state.revision + 1 };
    if (!stop.signal.aborted) ctx.clients.publish(TOPIC, state);
  };
  function windows<T = Windows>(action: string, input = ""): Promise<T> {
    return new Promise((resolve, reject) => {
      const exe = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
      const child = execFile(exe, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, action], {
        signal: stop.signal, windowsHide: true, timeout: action === "install" || action === "remove" ? 120_000 : 15_000, maxBuffer: 65_536,
      }, (error, output) => {
        if (error) return reject(error);
        try { resolve(JSON.parse(output)); } catch (invalid) { reject(invalid); }
      });
      child.stdin?.on("error", () => {});
      child.stdin?.end(input + "\n");
    });
  }
  async function notice(key: string, interval: number, zh: [string, string], en: [string, string]) {
    const now = Date.now();
    const last = lastNotice.get(key);
    if (last !== undefined && Math.abs(now - last) < interval) return;
    lastNotice.set(key, now);
    const [title, body] = settings().language === "en" ? en : zh;
    await notices.notify({ source: "shengl-timesync", title, body }).catch(() => {});
  }
  async function measure() {
    if (!state.windows || stop.signal.aborted) return null;
    const measurement = { at: Date.now(), offset: await measureOffset(state.windows.server, AbortSignal.any([stop.signal, AbortSignal.timeout(3_000)])) };
    publish({ measurement });
    return measurement.offset;
  }
  async function sync() {
    await windows<{ ok: boolean }>("sync");
    await ctx.sleep(8_000);
    return measure();
  }
  async function check() {
    const status = await windows("status");
    const fixed = settings().timeZone ?? "";
    publish({ windows: status, fixed });
    if (fixed && fixed !== status.zone && !status.automatic) {
      try {
        const updated = await windows("zone", fixed);
        publish({ windows: updated });
        if (updated.zone === fixed) await notice("zone", HOUR, ["已恢复固定时区", fixed], ["Fixed time zone restored", fixed]);
      } catch { publish({ error: "fix" }); }
    }
    const offset = await measure();
    if (offset === null) {
      due = Date.now() + (retries++ < 3 ? RETRY_MS : POLL_MS);
      if (retries > 3) retries = 0;
      return;
    }
    retries = 0;
    due = Date.now() + POLL_MS;
    if (!needsSync(offset) || stop.signal.aborted) return;
    const delta = Math.abs(offset);
    const span = delta < 60 ? delta.toFixed(2) : (delta / 60).toFixed(1);
    const unit = delta < 60 ? ["秒", "s"] : ["分钟", "min"];
    const zh = `时钟${offset > 0 ? "慢" : "快"}了 ${span} ${unit[0]}`;
    const en = `Clock was ${span} ${unit[1]} ${offset > 0 ? "slow" : "fast"}`;
    if (status.task !== "installed" && status.task !== "legacy") {
      if (delta >= 60) await notice("install", 168 * HOUR, [zh, "安装校时任务后可以自动校正。"], [en, "Install the resync task to correct it automatically."]);
      return;
    }
    try {
      const corrected = await sync();
      if (corrected === null || needsSync(corrected)) throw new Error("Correction unverified");
      if (delta >= 60) await notice("corrected", HOUR, [zh, "已校正。"], [en, "The clock is now in sync."]);
    } catch {
      publish({ error: "sync" });
      await notice("failed", HOUR, [zh, "未能确认校时成功。请检查网络或在岛上重试。"], [en, "Resync could not be verified. Check the network or try again on the island."]);
    }
  }
  function run(action: Action): Promise<State> {
    if (action === "get") return Promise.resolve(state);
    if (running) return action === "check" ? running : Promise.reject(new Error("Busy"));
    running = (async () => {
      publish({ error: null, busy: action });
      try {
        if (action === "fix" || action === "unfix") {
          const timeZone = action === "fix" ? (await windows("status")).zone : "";
          await ctx.config.set<Settings>({ timeZone });
        } else if (action === "install" || action === "remove") publish({ windows: await windows(action) });
        else if (action === "sync") {
          const offset = await sync();
          if (offset === null || needsSync(offset)) publish({ error: "sync" });
          return state;
        }
        await check();
      } catch {
        publish({ error: action });
        due = Date.now() + RETRY_MS;
      }
      return state;
    })().finally(() => { running = null; publish({ busy: null }); });
    return running;
  }
  function start(action: Action) {
    if (running && action !== "check") throw new Error("Busy");
    void run(action);
    return state;
  }
  ctx.clients.handle("get", () => state);
  for (const action of ["check", "sync", "install", "remove", "fix", "unfix"] as const) {
    ctx.clients.handle(action, (_params, caller) => {
      if (caller.window !== "island") throw new Error("Island action only");
      return start(action);
    });
  }
  ctx.commands.register("resync", () => start("sync"));
  ctx.config.onChange<Settings>((value) => { publish({ fixed: value.timeZone ?? "" }); due = 0; });
  ctx.setInterval(() => {
    const now = Date.now();
    if (!running && (now >= due || Math.abs(now - lastTick) > 10_000)) void run("check");
    lastTick = now;
  }, 2_000);
  void run("check");
}
