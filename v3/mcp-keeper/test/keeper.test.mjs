import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { isOurs, parseServers, restore, switchToHttp } from "../src/claude-config.ts";
import { httpArgs, identify, npmEntry } from "../src/launch.ts";
import { httpConfig, retryDelay } from "../src/model.ts";
import { ownsListener, parseListeners, startServer } from "../src/server.ts";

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

test("expects an owned loopback listener and rejects wildcard listeners", () => {
  const rows = parseListeners("TCP 127.0.0.1:8931 0.0.0.0:0 LISTENING 120\nTCP 127.0.0.1:8931 127.0.0.1:19999 ESTABLISHED 120");
  assert.equal(rows.length, 1);
  assert.equal(ownsListener(rows, 8931, 120), true);
  assert.equal(ownsListener(rows, 8931, 119), false);
  assert.equal(ownsListener([...rows, { address: "0.0.0.0", port: 8932, pid: 120 }], 8931, 120), false);
  assert.equal(ownsListener([...rows, { address: "[::]", port: 8932, pid: 120 }], 8931, 120), false);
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
