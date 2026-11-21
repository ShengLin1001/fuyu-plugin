import { spawn } from "node:child_process";
import { join } from "node:path";
import { MISSING_SQUEUE, parseQueue, queryScript } from "./queue.ts";

const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
export const sshExe = join(system32, "OpenSSH", "ssh.exe");
export const wslExe = join(system32, "wsl.exe");
const regExe = join(system32, "reg.exe");
const lxss = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss";

export type Result = { code: number | null; output: Buffer; timeout: boolean };
export type Execute = (exe: string, args: string[], options: { input?: string; signal: AbortSignal; timeout: number }) => Promise<Result>;
export const execute: Execute = (exe, args, { input, signal, timeout }) => new Promise((resolve) => {
  const deadline = AbortSignal.timeout(timeout);
  const child = spawn(exe, args, { windowsHide: true, signal: AbortSignal.any([signal, deadline]), stdio: ["pipe", "pipe", "ignore"] });
  const chunks: Buffer[] = [];
  let size = 0;
  child.on("error", () => {});
  child.stdout.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size <= 2 * 1024 * 1024) chunks.push(chunk);
    else child.kill();
  });
  child.on("close", (code) => resolve({ code: signal.aborted || deadline.aborted || size > 2 * 1024 * 1024 ? null : code, timeout: deadline.aborted, output: Buffer.concat(chunks) }));
  child.stdin.on("error", () => {});
  child.stdin.end(input);
});

export async function runningWsl(run: Execute, signal: AbortSignal) {
  const options = { signal, timeout: 5_000 };
  const guid = await run(regExe, ["query", lxss, "/v", "DefaultDistribution"], options);
  const id = guid.code === 0 && guid.output.toString().match(/REG_SZ\s+(\{[a-f\d-]{36}\})/i)?.[1];
  if (!id || signal.aborted) return null;
  const distro = await run(regExe, ["query", `${lxss}\\${id}`, "/v", "DistributionName"], options);
  const name = distro.code === 0 && distro.output.toString().match(/REG_SZ\s+([^\r\n]+)/)?.[1].trim();
  if (!name || signal.aborted) return null;
  const list = await run(wslExe, ["--list", "--running", "--quiet"], options);
  const text = list.output.includes(0) ? list.output.toString("utf16le") : list.output.toString("utf8");
  return list.code === 0 && text.split(/\r?\n/).some((line) => line.trim() === name) ? name : null;
}

export async function query(run: Execute, exe: string, args: string[], local: boolean, signal: AbortSignal) {
  const result = await run(exe, args, { input: queryScript(local), signal, timeout: 60_000 });
  if (local && result.code === MISSING_SQUEUE) return { kind: "skip" } as const;
  if (result.code !== 0) return { kind: "error", error: result.timeout ? "timeout" : "query" } as const;
  try { return { kind: "ok", jobs: parseQueue(result.output.toString("utf8")) } as const; }
  catch { return { kind: "error", error: "query" } as const; }
}
