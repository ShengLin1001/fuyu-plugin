import type { Context } from "fuyu-plugin";
import { useEffect, useState, type CSSProperties } from "react";
import { METHODS, TOPIC, barReadings, batteryTone, sortedDevices, type BatteryState, type DeviceReading, type PcReading } from "./model.ts";
import { TITLE, batteryText } from "./text.ts";
import "./styles.css";

type BatteryText = ReturnType<typeof batteryText>;

const PAGE_ID = "battery";
const INITIAL: BatteryState = { readings: null, failed: false, revision: -1 };

function useBattery(ctx: Context, refresh: boolean) {
  const [state, setState] = useState(INITIAL);
  useEffect(() => {
    let active = true;
    const take = (next: BatteryState) => {
      if (active) setState((current) => next.revision >= current.revision ? next : current);
    };
    const off = ctx.host.on(TOPIC, take);
    void ctx.host.call<BatteryState>(refresh ? METHODS.refresh : METHODS.get).then(take, () => {
      if (active) setState((current) => current.revision === -1 ? { ...current, failed: true } : current);
    });
    return () => { active = false; void off(); };
  }, [ctx, refresh]);
  return state;
}

function BatteryIcon({ size = 16, strokeWidth = 2 }: { size?: number | string; strokeWidth?: number | string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" aria-hidden="true">
      <rect x="3" y="6" width="16" height="12" rx="2" />
      <path d="M22 10v4M7 10v4m4-4v4" />
    </svg>
  );
}

function Row({ name, detail, percent, unknown }: { name: string; detail: string; percent: number | null; unknown: string }) {
  return (
    <li className="battery__row">
      <span className="battery__identity">
        <span className="battery__name" title={name}>{name}</span>
        <span className="battery__detail">{detail}</span>
      </span>
      <strong className="battery__value" aria-label={percent === null ? unknown : undefined}>{percent === null ? "—" : `${percent}%`}</strong>
    </li>
  );
}

function pcDetail(pc: PcReading, text: BatteryText) {
  if (pc.plugged) return text.plugged;
  if (pc.secondsLeft <= 0) return text.onBattery;
  const minutes = Math.floor(pc.secondsLeft / 60);
  return `${text.onBattery} · ${text.remaining(Math.floor(minutes / 60), minutes % 60)}`;
}

function deviceDetail(device: DeviceReading, text: BatteryText) {
  if (device.percent === null) return `${text.connected} · ${text.unknown}`;
  const parts = device.parts?.flatMap((level, index) => level < 0 ? [] : [`${text.parts[index]} ${level}%`]) ?? [];
  return [text.connected, ...parts].join(" · ");
}

export default function apply(ctx: Context) {
  function Page() {
    const text = batteryText();
    const { readings, failed } = useBattery(ctx, true);
    const devices = readings ? sortedDevices(readings.devices) : [];
    const connected = devices.filter((device) => device.connected);
    const remembered = devices.filter((device) => !device.connected && device.percent !== null);
    const hasReadings = Boolean(readings?.pc || connected.length || remembered.length);
    return (
      <section className="battery" aria-label={text.title}>
        {!hasReadings && <p className="battery__note" role="status">{failed && !readings ? text.failed : readings ? text.empty : text.loading}</p>}
        {failed && readings && <p className="battery__note" role="status">{text.stale}</p>}
        {(readings?.pc || connected.length > 0) && (
          <ul className="battery__list">
            {readings?.pc && <Row name={text.pc} detail={pcDetail(readings.pc, text)} percent={readings.pc.percent} unknown={text.unknown} />}
            {connected.map((device) => <Row key={device.id} name={device.name} detail={deviceDetail(device, text)} percent={device.percent} unknown={text.unknown} />)}
          </ul>
        )}
        {remembered.length > 0 && (
          <ul className="battery__list battery__list--remembered" aria-label={text.disconnected}>
            {remembered.map((device) => <Row key={device.id} name={device.name} detail={text.disconnected} percent={device.percent} unknown={text.unknown} />)}
          </ul>
        )}
      </section>
    );
  }

  function Collapsed() {
    const text = batteryText();
    const { readings, failed } = useBattery(ctx, false);
    const levels = readings ? barReadings(readings, text.pc) : [];
    if (!levels.length) return null;
    const label = levels.map(({ name, percent }) => `${name} ${percent}%`).join(" / ") + (failed ? ` · ${text.stale}` : "");
    return (
      <span className="battery-bar" title={label}>
        <span className="battery-bar__label">{label}</span>
        {levels.map(({ id, percent, plugged }) => (
          <span key={id} aria-hidden="true" className={`battery-bar__cell battery-bar__cell--${batteryTone(percent, plugged)}`}>
            <span className="battery-bar__fill" style={{ "--battery-level": `${percent}%` } as CSSProperties} />
          </span>
        ))}
      </span>
    );
  }

  ctx.slots.add("island.page/v1", { id: PAGE_ID, title: TITLE, component: Page, icon: BatteryIcon });
  ctx.slots.add("island.collapsed/v1", { id: "battery-bar", label: TITLE, hideable: true, opens: PAGE_ID, component: Collapsed });
}
