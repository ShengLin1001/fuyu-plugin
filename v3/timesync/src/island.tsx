import type { Context } from "fuyu-plugin";
import { useEffect, useState } from "react";
import { INITIAL, TITLE, TOPIC, needsSync, type Action, type State } from "./model.ts";
import "./styles.css";

export default function apply(ctx: Context) {
  function Page() {
    const chinese = (document.documentElement.lang || navigator.language).startsWith("zh");
    const tr = (zh: string, en: string) => chinese ? zh : en;
    const [state, setState] = useState(INITIAL);
    const [requesting, setRequesting] = useState(false);
    const busy = requesting || state.busy !== null;
    const [failed, setFailed] = useState(false);
    const [confirm, setConfirm] = useState<"install" | "remove" | null>(null);
    useEffect(() => {
      let active = true;
      const receive = (next: State) => { if (active) setState((prev) => next.revision >= prev.revision ? next : prev); };
      const off = ctx.host.on(TOPIC, receive);
      void ctx.host.call<State>("get").then(receive, () => { if (active) setFailed(true); });
      return () => { active = false; void off(); };
    }, []);
    async function run(action: Action) {
      setRequesting(true);
      setFailed(false);
      try {
        const next = await ctx.host.call<State>(action);
        setState((prev) => next.revision >= prev.revision ? next : prev);
      } catch { setFailed(true); }
      finally { setRequesting(false); }
    }
    const { windows, measurement, fixed, error } = state;
    const ownTask = windows?.task === "installed" || windows?.task === "legacy";
    const offset = measurement?.offset;
    const span = offset == null ? "—" : `${Math.abs(offset).toFixed(2)} ${tr("秒", "s")}`;
    const button = (action: Action, label: string) => (
      <button type="button" disabled={busy} onClick={() => action === "install" || action === "remove" ? setConfirm(action) : void run(action)}>{label}</button>
    );
    return <section className="timesync" aria-label={tr(TITLE["zh-CN"], TITLE.en)}>
      <article>
        <div><strong>{tr("时钟偏差", "Clock offset")} · {span}</strong>
          <p>{!measurement ? tr("等待读取时间服务器…", "Waiting for a time sample…") : offset === null ? tr("时间服务器没有回应", "No reply from the time server") : needsSync(offset ?? null) ? (offset! > 0 ? tr("本机时钟慢", "Local clock is slow") : tr("本机时钟快", "Local clock is fast")) : tr("时钟正常", "In sync")}
            {measurement && ` · ${windows?.server ?? ""} · ${new Date(measurement.at).toLocaleTimeString(chinese ? "zh-CN" : "en", { hour: "2-digit", minute: "2-digit" })}`}</p></div>
        <div>{button("check", tr("重新检测", "Check again"))}{ownTask && button("sync", tr("立即校时", "Sync now"))}</div>
      </article>
      <article>
        <div><strong>{tr("Windows 校时任务", "Windows resync task")}</strong>
          <p>{windows?.task === "legacy" ? tr("正在沿用旧任务", "Using the existing legacy task") : windows?.task === "installed" ? tr("已安装 · 开机和联网时也会运行", "Installed · Runs at startup and on network connection") : windows?.task === "conflict" ? tr("存在同名任务，插件不会覆盖", "Name conflict; the existing task will not be overwritten") : tr("安装后可自动校时，需要管理员确认", "Install to resync automatically. Requires administrator approval.")}</p></div>
        <div>{windows && (windows.task === "missing" || windows.task === "legacy") && button("install", ownTask ? tr("迁移", "Migrate") : tr("安装", "Install"))}{ownTask && button("remove", tr("卸载", "Remove"))}</div>
      </article>
      {confirm && <article className="timesync__confirm">
        <p>{confirm === "remove" ? tr("卸载任务后，即使不打开浮屿也能校时的功能会停止。", "Removing the task stops automatic resync when Fuyu is closed.") : tr("Windows 会要求管理员确认。这只会安装或迁移本插件的任务。", "Windows will ask for administrator approval. Only this plugin’s task is installed or migrated.")}</p>
        <div><button type="button" onClick={() => setConfirm(null)}>{tr("取消", "Cancel")}</button><button type="button" disabled={busy} onClick={() => { setConfirm(null); void run(confirm); }}>{tr("继续", "Continue")}</button></div>
      </article>}
      <article>
        <div><strong>{tr("时区", "Time zone")} · {windows?.zone ?? "—"}</strong><p>{windows?.automatic ? tr("Windows 正在自动设置时区；插件不会改动", "Windows sets the zone automatically; the plugin will not override it") : fixed ? `${tr("固定为", "Fixed to")} ${fixed}` : tr("未固定时区", "Time zone not fixed")}</p></div>
        <div>{fixed ? button("unfix", tr("取消固定", "Unfix")) : windows && !windows.automatic && button("fix", tr("固定当前时区", "Fix current zone"))}</div>
      </article>
      <p role="status">{busy ? tr("处理中…", "Working…") : failed || error ? tr("操作未完成。请检查状态后重试。", "Could not complete the operation. Check the status before retrying.") : ""}</p>
    </section>;
  }
  ctx.slots.add("island.page/v1", { id: "timesync", title: TITLE, component: Page });
}
