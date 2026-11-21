import assert from "node:assert/strict";
import { test } from "node:test";
import { counts, nextPoll, parseQueue, queryScript, sshArgs } from "../src/queue.ts";
import { execute, query, runningWsl } from "../src/query.ts";

const sample = ["42", "PD", "job|example", "0:00", "2:00", "debug", "1", "4", "gpu:1", "N/A", "N/A", "(Priority)", "/scratch/a|b"].join("\u001f");

test("skips the login banner and preserves delimiters in job names and paths", () => {
  const [job] = parseQueue(`Welcome\r\n__fuyu_squeue__\n${sample}\n`);
  assert.equal(job.name, "job|example");
  assert.equal(job.workdir, "/scratch/a|b");
  assert.deepEqual(counts([job]), { R: 0, PD: 1, CG: 0, other: 0 });
  assert.throws(() => parseQueue(sample));
  assert.throws(() => parseQueue("__fuyu_squeue__\ncorrupt"));
});

test("SSH arguments use trusted host keys, no forwarding and validated destinations", () => {
  const args = sshArgs("test-cluster", { host: "compute.example.test", user: "guest", port: 2222 });
  assert.ok(args.includes("StrictHostKeyChecking=yes"));
  assert.ok(args.includes("ClearAllForwardings=yes"));
  assert.deepEqual(args.slice(-4), ["-p", "2222", "--", "guest@compute.example.test"]);
  assert.throws(() => sshArgs("-oProxyCommand", null));
  assert.throws(() => sshArgs("test-cluster", { host: "a b" }));
  assert.throws(() => sshArgs("test-cluster", { host: "a", port: 65536 }));
});

test("only a clean result with a marker clears an old queue; failures schedule 99 retries", async () => {
  const signal = new AbortController().signal;
  const ok = async (_exe, _args, extra) => {
    assert.match(extra.input, /squeue -h -u `id -un`/);
    return { code: 0, output: Buffer.from("__fuyu_squeue__\n"), timeout: false };
  };
  assert.deepEqual(await query(ok, "fake-ssh", [], false, signal), { kind: "ok", jobs: [] });
  assert.deepEqual(await query(async () => ({ code: 255, output: Buffer.from("__fuyu_squeue__\n"), timeout: false }), "fake-ssh", [], false, signal), { kind: "error", error: "query" });
  assert.deepEqual([0, 1, 99, 100].map((failures) => nextPoll(100, failures)), [60100, 10100, 10100, 60100]);
});

test("does not start a stopped WSL distribution", async () => {
  const signal = new AbortController().signal;
  const fixture = (output, encoding) => ({ code: 0, output: Buffer.from(output, encoding), timeout: false });
  const calls = [];
  const fake = async (_exe, args) => {
    calls.push(args);
    if (args.at(-1) === "DefaultDistribution") return fixture("    REG_SZ    {12345678-1234-1234-1234-123456789abc}\r\n");
    if (args.at(-1) === "DistributionName") return fixture("    REG_SZ    TestLinux\r\n");
    return fixture("OtherLinux\r\n", "utf16le");
  };
  assert.equal(await runningWsl(fake, signal), null);
  assert.deepEqual(calls.at(-1), ["--list", "--running", "--quiet"]);
  assert.match(queryScript(true), /command -v squeue/);
});

test("bounded child receives UTF-8 input and completes without SSH", async () => {
  const result = await execute(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], { input: "mock queue 数据", signal: new AbortController().signal, timeout: 10_000 });
  assert.equal(result.code, 0);
  assert.equal(result.output.toString(), "mock queue 数据");
});
