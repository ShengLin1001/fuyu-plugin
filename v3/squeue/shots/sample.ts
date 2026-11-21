import { type Job, type State } from "../src/queue.ts";

const now = Date.parse("2026-11-20T09:42:00+08:00");
const job: Job = { id: "40231", state: "R", name: "relax-sample", elapsed: "15:40", limit: "4:00:00", partition: "compute", nodes: "1", cpus: "32", gres: "gpu:1", submit: "2026-11-20T09:00:00", start: "2026-11-20T09:26:20", reason: "node01", workdir: "/scratch/example/project/relax" };
const state: State = { revision: 1, loading: false, hostsUnavailable: false, sources: [
  { id: "ssh:compute-a", label: "compute-a", checkedAt: now, failedSince: 0, error: null, jobs: [job, { ...job, id: "40234", state: "PD", name: "scan-sample", reason: "(Priority)", workdir: "/scratch/example/project/scan" }, { ...job, id: "40236", state: "CG", name: "export-sample", workdir: "/scratch/example/project/export" }] },
  { id: "ssh:compute-b", label: "compute-b", checkedAt: now - 180_000, failedSince: now - 120_000, error: "timeout", jobs: [{ ...job, id: "721", state: "CF", name: "analysis-sample" }] },
] };
export default { now, host: { calls: { get: state, refresh: state } } };
