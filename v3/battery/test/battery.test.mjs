import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startHost } from "fuyu-plugin/host";
import { build } from "fuyu-plugin";
import { METHODS, barReadings, batteryTone, parseReadings } from "../src/model.ts";

const pc = { percent: 5, plugged: true, secondsLeft: -1 };
const device = (id, name, percent, connected = true) => ({ id, name, percent, connected, parts: null });
const windowsOnly = { skip: process.platform !== "win32", timeout: 60_000 };

test("bar puts the PC first, sorts known connected levels and stops at four", () => {
  const snapshot = { pc, devices: [device("5", "Z", 80), device("4", "D", 10), device("3", "B", null), device("2", "C", 95), device("1", "A", 20), device("0", "A", 100, false)] };
  assert.deepEqual(barReadings(snapshot, "PC").map(({ id }) => id), ["pc", "1", "2", "4"]);
  assert.deepEqual(barReadings({ ...snapshot, pc: null }, "PC").map(({ id }) => id), ["1", "2", "4", "5"]);
  assert.deepEqual([0, 10, 11, 20, 21].map((percent) => batteryTone(percent, false)), ["critical", "critical", "low", "low", "normal"]);
  assert.equal(batteryTone(pc.percent, pc.plugged), "normal");
});

test("reader protocol distinguishes empty and unavailable from invalid output", () => {
  const sample = { pc: null, devices: [device("000000000001", "蓝牙键盘", null)] };
  assert.deepEqual(parseReadings(JSON.stringify(sample)), sample);
  assert.deepEqual(parseReadings('{"pc":null,"devices":[]}'), { pc: null, devices: [] });
  assert.throws(() => parseReadings(JSON.stringify({ ...sample, pc: { ...pc, percent: 101 } })), /Invalid response/);
  assert.throws(() => parseReadings(JSON.stringify({ ...sample, devices: [device("bad", "Mouse", 25)] })), /Invalid response/);
});

test("built Windows plugin reads hardware, registers its island client and disposes its timer", windowsOnly, async () => {
  const root = await mkdtemp(join(tmpdir(), "fuyu-battery-test-"));
  const built = await build(import.meta.dirname + "/..", { outDir: join(root, "package") });
  const id = "@shenglin1001/battery";
  await writeFile(join(root, "plugins.yml"), `- id: ${JSON.stringify(id)}\n  source: dev\n  path: ${JSON.stringify(built.outDir)}\n`);
  const host = await startHost({ dir: root, appVersion: "0.3.11" });
  try {
    await host.settle();
    assert.equal(host.status().find((entry) => entry.id === id)?.state, "running", JSON.stringify(host.status()));
    assert.deepEqual(host.clients().map(({ window }) => window), ["island"]);
    const [first, second] = await Promise.all([
      host.ctx.clients.call(id, METHODS.get, null, "island"),
      host.ctx.clients.call(id, METHODS.refresh, null, "island"),
    ]);
    assert.equal(first.failed, false, JSON.stringify(host.logs));
    assert.equal(host.timers()[id], 1);
    assert.equal(second.failed, false, JSON.stringify(host.logs));
    assert.ok(second.revision >= first.revision && first.revision > 0);
    assert.deepEqual(parseReadings(JSON.stringify(first.readings)), first.readings);
  } finally {
    await host.stop();
  }
  assert.equal(host.timers()[id], undefined);
});

test("optional AirPods helper compiles and decodes both ear orientations", windowsOnly, () => {
  const path = join(import.meta.dirname, "..", "assets", "power.ps1").replaceAll("'", "''");
  const decode = (flags) => `[FocusdAppleAdverts]::Decode([byte[]](7,25,1,0x36,0x20,${flags},0x43,0x8F,0x10)) -join ' '`;
  const script = `$ErrorActionPreference = 'Stop'; . '${path}'; Import-AppleAdverts; ${decode("0x21")}; ${decode("0x01")}`;
  const executable = join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const result = spawnSync(executable, ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", timeout: 30_000, windowsHide: true });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  assert.deepEqual(result.stdout.trim().split(/\r?\n/), ["8246 30 40 -1", "8246 40 30 -1"]);
});
