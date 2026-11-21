const fields = ["id", "state", "name", "elapsed", "limit", "partition", "nodes", "cpus", "gres", "submit", "start", "reason", "workdir"] as const;
const columns = ["%i", "%t", "%j", "%M", "%l", "%P", "%D", "%C", "%b", "%V", "%S", "%R", "%Z"];
const sep = "\u001f";
const marker = "__fuyu_squeue__";
export const MISSING_SQUEUE = 99;
export const TITLE = { "zh-CN": "作业队列", en: "Job queue" };
export const TOPIC = "queue";
export type Job = Record<typeof fields[number], string>;
export type Source = { id: string; label: string; jobs: Job[] | null; checkedAt: number; failedSince: number; error: "timeout" | "query" | null };
export type State = { sources: Source[]; hostsUnavailable: boolean; loading: boolean; revision: number };
export const INITIAL: State = { sources: [], hostsUnavailable: false, loading: true, revision: 0 };

export function queryScript(local: boolean) {
  return (local ? `command -v squeue >/dev/null 2>&1 || exit ${MISSING_SQUEUE}\n` : "") +
    `echo ${marker}\nsqueue -h -u \`id -un\` -o '${columns.join(sep)}'\n`;
}

export function parseQueue(stdout: string) {
  const lines = stdout.split(/\r?\n/);
  const start = lines.indexOf(marker);
  if (start < 0) throw new Error("Missing queue marker");
  return lines.slice(start + 1).filter((line) => line.trim()).map((line) => {
    const parts = line.split(sep);
    if (parts.length !== fields.length || !/^\d/.test(parts[0].trim()) || !/^[A-Z]{1,4}$/.test(parts[1].trim())) throw new Error("Invalid queue row");
    return Object.fromEntries(fields.map((field, index) => [field, parts[index].trim()])) as Job;
  });
}

const aliasPattern = /^[A-Za-z0-9_.@][A-Za-z0-9_.@-]{0,63}$/;
const hostPattern = /^[A-Za-z0-9_.:][A-Za-z0-9_.:-]{0,252}$/;
const userPattern = /^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,31}$/;
const options = ["-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=5", "-o", "ServerAliveCountMax=3", "-o", "ClearAllForwardings=yes", "-o", "PermitLocalCommand=no", "-T"];

export function sshArgs(alias: string, custom: unknown) {
  if (!aliasPattern.test(alias)) throw new Error("Invalid SSH alias");
  let destination = alias;
  const extra: string[] = [];
  if (custom != null) {
    const { host, user, port } = custom as Record<string, unknown>;
    if (typeof host !== "string" || !hostPattern.test(host)) throw new Error("Invalid SSH host");
    if (user != null && (typeof user !== "string" || !userPattern.test(user))) throw new Error("Invalid SSH user");
    if (port != null && (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535)) throw new Error("Invalid SSH port");
    destination = user ? `${user}@${host}` : host;
    if (port != null) extra.push("-p", String(port));
  }
  return [...options, ...extra, "--", destination];
}

export function counts(jobs: Job[]) {
  const totals = { R: 0, PD: 0, CG: 0, other: 0 };
  for (const { state } of jobs) {
    if (state === "R" || state === "PD" || state === "CG") totals[state]++;
    else totals.other++;
  }
  return totals;
}

export function nextPoll(time: number, failures: number) {
  return time + (failures > 0 && failures <= 99 ? 10_000 : 60_000);
}
