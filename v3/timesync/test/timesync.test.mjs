import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { join } from "node:path";
import { test } from "node:test";
import { measureOffset, readOffset, writeTimestamp } from "../src/ntp.ts";
import { needsSync } from "../src/model.ts";

function answer(request, at) {
  const reply = Buffer.alloc(48);
  reply[0] = 0x24;
  reply[1] = 2;
  request.copy(reply, 24, 40, 48);
  writeTimestamp(reply, 32, at);
  writeTimestamp(reply, 40, at);
  return reply;
}

test("checks request correlation, response validity, clock direction and NTP rollover", () => {
  const now = Date.UTC(2040, 0, 1);
  const request = Buffer.alloc(48);
  writeTimestamp(request, 40, now);
  const reply = answer(request, now - 3000);
  assert.equal(readOffset(reply, request, now, now), -3);
  reply[24] ^= 1;
  assert.equal(readOffset(reply, request, now, now), null);
  assert.deepEqual([null, -3, -2, 0, 2, 2.01].map(needsSync), [false, true, false, false, false, true]);
});

test("measures only a loopback fake SNTP peer and times out when it stops replying", async () => {
  const socket = createSocket("udp4");
  socket.bind(0, "127.0.0.1");
  await once(socket, "listening");
  try {
    const port = socket.address().port;
    socket.once("message", (request, peer) => socket.send(answer(request, Date.now() + 5_000), peer.port, peer.address));
    const offset = await measureOffset("127.0.0.1", AbortSignal.timeout(3_000), port);
    assert.ok(offset > 4.5 && offset < 5.5, String(offset));
    assert.equal(await measureOffset("127.0.0.1", AbortSignal.timeout(50), port), null);
  } finally { socket.close(); }
});

test("validates scripts and reads Windows status without touching system state", { skip: process.platform !== "win32", timeout: 45_000 }, () => {
  const root = join(import.meta.dirname, "..", "assets");
  const exe = join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const quoted = (value) => `'${value.replaceAll("'", "''")}'`;
  const script = `
    $ErrorActionPreference = 'Stop'
    foreach ($file in @(${quoted(join(root, "windows.ps1"))}, ${quoted(join(root, "task-admin.ps1"))})) {
      $tokens = $null; $errors = $null
      $null = [System.Management.Automation.Language.Parser]::ParseFile($file, [ref]$tokens, [ref]$errors)
      if ($errors) { throw ($errors | Out-String) }
    }
    . ${quoted(join(root, "task-admin.ps1"))}
    if (Test-OwnTask @{ Description = 'Some other task' }) { throw 'Wrong task ownership' }
    if (-not (Test-OwnTask @{ Description = "Owned $ownerSuffix" })) { throw 'Lost legacy ownership' }
    & ${quoted(join(root, "windows.ps1"))} status
  `;
  const result = spawnSync(exe, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { encoding: "utf8", timeout: 30_000, windowsHide: true });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  const status = JSON.parse(result.stdout);
  assert.ok(["installed", "legacy", "missing", "conflict"].includes(status.task));
  assert.equal(typeof status.zone, "string");
  assert.equal(typeof status.automatic, "boolean");
});

test("registers the owned task before removing the legacy task and preserves it on failure", { skip: process.platform !== "win32", timeout: 30_000 }, () => {
  const exe = join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const result = spawnSync(exe, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(import.meta.dirname, "task-fixture.ps1")], { encoding: "utf8", timeout: 20_000, windowsHide: true });
  assert.equal(result.status, 0, result.stderr || String(result.error));
});
