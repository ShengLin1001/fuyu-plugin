import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { isOurs, matchRecipeEndpoint, parseServers, restore, switchToHttp } from "../src/claude-config.ts";
import { classifyUnmanaged } from "../src/host.ts";
import { httpArgs, identify, npmEntry } from "../src/launch.ts";
import { httpConfig, retryDelay } from "../src/model.ts";
import { ownsListener, parseListeners, parseProcesses, processTreePids, startServer } from "../src/server.ts";

const original = { command: "npx", args: ["-y", "@playwright/mcp@1.2.3", "--extension"], env: { EXAMPLE: "fake-test-value" } };
function config(initial) {
  const entries = structuredClone(initial);
  return {
    read: async () => structuredClone(entries),
    remove: async (name) => { delete entries[name]; },
    add: async (name, value) => { if (Object.hasOwn(entries, name)) throw new Error("Already present"); entries[name] = structuredClone(value); },
  };
}

test("only known launchers are eligible, and server flags cannot override the loopback bind", () => {
  assert.deepEqual(httpArgs(identify(original)), ["--extension", "--host", "127.0.0.1", "--port", "8931"]);
  assert.equal(identify({ command: "unknown", args: ["@playwright/mcp"] }), null);
  assert.equal(httpArgs(identify({ ...original, args: [...original.args, "--host=0.0.0.0"] })), null);
  assert.equal(httpArgs(identify({ ...original, args: [...original.args, "--config", "something.json"] })), null);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(retryDelay), [5000, 10000, 20000, 40000, 60000, 60000]);
});

test("finds an exact installed version without running its entry or accepting path escapes", async () => {
  const root = await mkdtemp(join(tmpdir(), "fuyu-keeper-test-"));
  const dir = join(root, "node_modules", "@playwright", "mcp");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "cli.js"), "throw new Error('must not execute')");
  await writeFile(join(dir, "package.json"), JSON.stringify({ name: "@playwright/mcp", version: "1.2.3", bin: "cli.js" }));
  assert.match(await npmEntry("@playwright/mcp", "1.2.3", [root]), /cli\.js$/);
  assert.equal(await npmEntry("@playwright/mcp", "1.2.4", [root]), null);
  await writeFile(join(dir, "package.json"), JSON.stringify({ name: "@playwright/mcp", version: "1.2.3", bin: "../outside.js" }));
  await writeFile(join(dir, "..", "outside.js"), "void 0");
  assert.equal(await npmEntry("@playwright/mcp", undefined, [root]), null);
});

test("switches and restores just one entry; interrupted writes are recoverable", async () => {
  const other = { type: "http", url: "https://example.test/mcp" };
  const cfg = config({ test: original, other });
  await switchToHttp(cfg, "test", original, "playwright");
  assert.ok(isOurs((await cfg.read()).test, "playwright"));
  assert.equal(await restore(cfg, "test", original, "playwright"), true);
  assert.deepEqual(await cfg.read(), { test: original, other });
  await cfg.remove("test");
  assert.equal(await restore(cfg, "test", original, "playwright"), true);
  assert.deepEqual(await cfg.read(), { test: original, other });
});

test("never restores over another writer's changes or mistakes a token-bearing URL for our entry", async () => {
  const edited = { ...httpConfig("playwright"), headers: { Example: "fake-test-value" } };
  const cfg = config({ test: edited });
  assert.equal(await restore(cfg, "test", original, "playwright"), false);
  await assert.rejects(switchToHttp(cfg, "test", original, "playwright"), /changed/);
  assert.deepEqual(await cfg.read(), { test: edited });
  assert.deepEqual(parseServers('{"mcpServers":{"ok":{"command":"example"},"-option":{},"bad":[]}}'), { ok: { command: "example" } });
});

test("expects an owned loopback listener, accepts verified descendants, and rejects non-listening or wildcard rows", () => {
  const rows = parseListeners([
    "TCP 127.0.0.1:8931 0.0.0.0:0 LISTENING 120",
    "TCP 127.0.0.1:8931 127.0.0.1:19999 ESTABLISHED 120",
    "TCP 127.0.0.1:8932 0.0.0.0:0 BOUND 120",
    "TCP 127.0.0.1:8933 0.0.0.0:0 TIME_WAIT 120",
    "TCP 127.0.0.1:8934 0.0.0.0:0 LISTENING 0",
  ].join("\n"));
  assert.equal(rows.length, 1);
  assert.equal(ownsListener(rows, 8931, 120), true);
  assert.equal(ownsListener(rows, 8931, 119), false);
  assert.equal(ownsListener([...rows, { address: "0.0.0.0", port: 8932, pid: 120 }], 8931, 120), false);
  assert.equal(ownsListener([...rows, { address: "[::]", port: 8932, pid: 120 }], 8931, 120), false);

  const procs = parseProcesses([
    "100 10 20261122060000000000",
    "200 100 20261122060001000000",
    "300 200 20261122060002000000",
    "400 100 20261122055959000000",
    "999 10 20261122060003000000",
  ].join("\n"));
  assert.deepEqual([...processTreePids(100, procs)].sort((a, b) => a - b), [100, 200, 300]);
  assert.equal(ownsListener([{ address: "127.0.0.1", port: 8932, pid: 300 }], 8932, 100, procs), true);
  assert.equal(ownsListener([{ address: "127.0.0.1", port: 8932, pid: 400 }], 8932, 100, procs), false);
  assert.equal(ownsListener([{ address: "127.0.0.1", port: 8932, pid: 999 }], 8932, 100, procs), false);
  assert.equal(ownsListener([{ address: "0.0.0.0", port: 8932, pid: 300 }], 8932, 100, procs), false);
  assert.equal(ownsListener([
    { address: "127.0.0.1", port: 8932, pid: 300 },
    { address: "127.0.0.1", port: 8932, pid: 999 },
  ], 8932, 100, procs), false);
});

test("classifies unmanaged stdio, legacy local endpoints, and external HTTP entries without hiding them", () => {
  assert.equal(matchRecipeEndpoint(httpConfig("windows-mcp")), "windows-mcp");
  assert.equal(matchRecipeEndpoint({ ...httpConfig("windows-mcp"), headers: { Authorization: "Bearer x" } }), null);

  const launch = { recipe: "playwright", exe: "node.exe", args: [], env: {} };
  assert.deepEqual(classifyUnmanaged("playwright", original, launch, false, new Set()), {
    name: "playwright", recipe: "playwright", managed: false, state: "available",
  });
  assert.deepEqual(classifyUnmanaged("playwright", original, launch, true, new Set()), {
    name: "playwright", recipe: "playwright", managed: false, state: "error",
  });
  assert.deepEqual(classifyUnmanaged("windows-mcp", httpConfig("windows-mcp"), null, false, new Set([8932])), {
    name: "windows-mcp", recipe: "windows-mcp", managed: false, state: "legacy", listening: true,
  });
  assert.deepEqual(classifyUnmanaged("windows-mcp", httpConfig("windows-mcp"), null, false, new Set()), {
    name: "windows-mcp", recipe: "windows-mcp", managed: false, state: "legacy", listening: false,
  });
  assert.deepEqual(classifyUnmanaged("remote", { type: "http", url: "https://example.test/mcp" }, null, false, new Set()), {
    name: "remote", recipe: null, managed: false, state: "external",
  });
  assert.deepEqual(classifyUnmanaged("custom", { command: "unknown", args: [] }, null, false, new Set()), {
    name: "custom", recipe: null, managed: false, state: "unsupported",
  });
});

test("checks a real loopback listener, refuses a busy port and stops its own fake server", { skip: process.platform !== "win32", timeout: 30_000 }, async () => {
  const occupied = createServer().listen(0, "127.0.0.1");
  await once(occupied, "listening");
  const { port } = occupied.address();
  const signal = AbortSignal.timeout(20_000);
  const fixture = { recipe: "playwright", exe: process.execPath, args: ["-e", `require('node:http').createServer((req, res) => res.end('fixture')).listen(${port}, '127.0.0.1')`], env: process.env };
  try {
    await assert.rejects(startServer({ sleep }, fixture, signal, port), /in use/);
    assert.equal(occupied.listening, true);
  } finally {
    occupied.close();
    await once(occupied, "close");
  }
  const server = await startServer({ sleep }, fixture, signal, port);
  try {
    assert.equal(await server.ready(), true);
    assert.equal(await (await fetch(`http://127.0.0.1:${port}/mcp`, { signal })).text(), "fixture");
  } finally { server.stop(); }
  for (let i = 0; i < 25; i++) {
    const connected = await fetch(`http://127.0.0.1:${port}/mcp`, { signal }).then(() => true, () => false);
    if (!connected) return;
    await sleep(100);
  }
  assert.fail("The plugin's child process is still listening after stop");
});

test("accepts a multi-level descendant listener and stops the whole process tree", { skip: process.platform !== "win32", timeout: 30_000 }, async () => {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  await once(probe, "close");
  const signal = AbortSignal.timeout(25_000);
  const grandchild = `require('node:http').createServer((req, res) => res.end('grandchild')).listen(${port}, '127.0.0.1')`;
  const middle = `const { spawn } = require('node:child_process'); const c = spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'ignore' }); c.on('exit', () => process.exit(0));`;
  const launcher = `const { spawn } = require('node:child_process'); const c = spawn(process.execPath, ['-e', ${JSON.stringify(middle)}], { stdio: 'ignore' }); c.on('exit', () => process.exit(0));`;
  const fixture = { recipe: "windows-mcp", exe: process.execPath, args: ["-e", launcher], env: process.env };
  const server = await startServer({ sleep }, fixture, signal, port);
  try {
    assert.equal(await server.ready(), true);
    assert.equal(await (await fetch(`http://127.0.0.1:${port}/mcp`, { signal })).text(), "grandchild");
  } finally { server.stop(); }
  for (let i = 0; i < 30; i++) {
    const connected = await fetch(`http://127.0.0.1:${port}/mcp`, { signal }).then(() => true, () => false);
    if (!connected) return;
    await sleep(100);
  }
  assert.fail("The descendant process is still listening after stop");
});
