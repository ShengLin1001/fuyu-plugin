export const METHODS = { get: "getBattery", refresh: "refreshBattery" } as const;
export const TOPIC = "battery";

export interface PcReading {
  percent: number;
  plugged: boolean;
  secondsLeft: number;
}

export interface DeviceReading {
  id: string;
  name: string;
  percent: number | null;
  connected: boolean;
  parts: number[] | null;
}

export interface Readings {
  pc: PcReading | null;
  devices: DeviceReading[];
}

export interface BatteryState {
  readings: Readings | null;
  failed: boolean;
  revision: number;
}

type BarReading = { id: string; name: string; percent: number; plugged: boolean };

export function barReadings(readings: Readings, pcName: string): BarReading[] {
  const levels: BarReading[] = readings.pc ? [{ id: "pc", name: pcName, ...readings.pc }] : [];
  for (const device of sortedDevices(readings.devices)) {
    if (!device.connected || device.percent === null) continue;
    levels.push({ id: device.id, name: device.name, percent: device.percent, plugged: false });
    if (levels.length === 4) break;
  }
  return levels;
}

export function sortedDevices(devices: DeviceReading[]): DeviceReading[] {
  return [...devices].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function batteryTone(percent: number, plugged: boolean): "normal" | "low" | "critical" {
  if (plugged || percent > 20) return "normal";
  return percent <= 10 ? "critical" : "low";
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function isPc(value: unknown): value is PcReading {
  return record(value) && integer(value.percent, 0, 100) && typeof value.plugged === "boolean" && integer(value.secondsLeft, -1, 0xffffffff);
}

function isDevice(value: unknown): value is DeviceReading {
  return record(value) && typeof value.id === "string" && /^[0-9A-F]{12}$/.test(value.id) &&
    typeof value.name === "string" && typeof value.connected === "boolean" &&
    (value.percent === null || integer(value.percent, 0, 100)) &&
    (value.parts === null || (Array.isArray(value.parts) && value.parts.length === 3 && value.parts.every((part) => integer(part, -1, 100))));
}

export function parseReadings(line: string): Readings {
  const value: unknown = JSON.parse(line);
  if (!record(value) || (value.pc !== null && !isPc(value.pc)) || !Array.isArray(value.devices) || !value.devices.every(isDevice)) {
    throw new Error("Invalid response from the Windows battery reader");
  }
  return { pc: value.pc, devices: value.devices };
}
