import type { Context } from "fuyu-plugin";
import { useEffect, useState } from "react";
import { INITIAL, TITLE, TOPIC, endpoint, type Row, type State } from "./model.ts";
import "./styles.css";

type Action = "enable" | "restore" | "restart" | "forget";

export default function apply(ctx: Context) {
  function Page() {
    const zh = (document.documentElement.lang || navigator.language).toLowerCase().startsWith("zh");
    const tr = (cn: string, en: string) => zh ? cn : en;
    const [state, setState] = useState(INITIAL);
    const [requesting, setPending] = useState(false);
    const pending = requesting || state.busy;
    const [failed, setFailed] = useState(false);
    const [confirm, setConfirm] = useState<{ action: Action; name: string } | null>(null);
    useEffect(() => {
      let active = true;
      const take = (next: State) => { if (active) setState((old) => next.revision >= old.revision ? next : old); };
      const off = ctx.host.on(TOPIC, take);
      void ctx.host.call<State>("get").then(take, () => { if (active) setFailed(true); });
      return () => { active = false; void off(); };
    }, []);
    async function act(action: Action | "refresh", name?: string) {
      setPending(true);
      setFailed(false);
      try {
        const next = await ctx.host.call<State>(action, { name });
        setState((old) => next.revision >= old.revision ? next : old);
      } catch { setFailed(true); }
      finally { setPending(false); }
    }
    function describe(row: Row) {
      switch (row.state) {
        case "available": return tr("可共享", "Can be shared");
        case "unsupported": return tr("不支持此配置，或本机未安装", "Unsupported configuration or not installed locally");
        case "running": return tr("正在共享", "Sharing");
        case "retry": return tr("暂未运行，等待重试", "Not running; waiting to retry");
        case "changed": return tr("配置已改变；已保留原配置备份", "Configuration changed; original backup retained");
        case "error": return tr("操作未完成；未覆盖其他配置", "Operation incomplete; other entries left unchanged");
        case "external": return tr("由外部管理（HTTP）", "Managed externally (HTTP)");
        case "legacy": return row.listening
          ? tr("外部正在监听（未由 V3 托管）；如从 V2 迁移请先还原原配置", "Listening externally (not managed by V3); if migrating from V2, restore the original config first")
          : tr("未由 V3 托管（端口未监听）；如为 V2 遗留请先还原原配置后再共享", "Not managed by V3 (port not listening); if left over from V2, restore the original config before sharing");
      }
    }
    return <section className="keeper" aria-label={tr(TITLE["zh-CN"], TITLE.en)}>
      <header><div><strong>{tr("本机 MCP 服务", "Local MCP servers")}</strong><p>{tr("只让新会话改用共享地址。停用插件前，请还原原来的配置。", "Only new sessions use the shared endpoint. Restore the original configuration before disabling this plugin.")}</p></div>
        <button type="button" disabled={pending} onClick={() => void act("refresh")}>{tr("刷新", "Refresh")}</button></header>
      {(pending || failed || !state.available) && <p role="status">{pending ? tr("处理中…", "Working…") : tr("暂时无法完成操作。检查浮屿和 Claude Code 配置后重试。", "Could not complete the operation. Check Fuyu and the Claude Code configuration, then try again.")}</p>}
      {confirm && <article className="keeper__confirm"><div><strong>{confirm.name}</strong><p>{confirm.action === "enable" ? tr("启动已安装的服务并把这一项的用户级配置改为本机 HTTP？原配置将备份到系统凭据库。", "Start the installed server and change this user entry to local HTTP? The original is saved in the system credential store.") : confirm.action === "forget" ? tr("保留当前配置并丢弃插件保存的原配置？此操作不可撤销。", "Keep the current configuration and discard the saved original? This cannot be undone.") : tr("还原原来的用户级配置并停止共享服务？", "Restore the original user entry and stop the shared server?")}</p></div>
        <div><button type="button" onClick={() => setConfirm(null)}>{tr("取消", "Cancel")}</button><button type="button" disabled={pending} onClick={() => { setConfirm(null); void act(confirm.action, confirm.name); }}>{tr("确认", "Confirm")}</button></div></article>}
      {!state.rows.length && state.available && <p>{state.revision ? tr("没有可显示的本机用户级服务。", "No local user-scope servers to show.") : tr("正在读取配置…", "Reading configuration…")}</p>}
      <ul>{state.rows.map((row) => <li key={row.name}>
        <div><strong>{row.name}</strong><p>{describe(row)}{row.recipe && row.state !== "unsupported" ? ` · ${endpoint(row.recipe)}` : ""}</p></div>
        <div>{(row.state === "available" || (row.state === "error" && !row.managed)) && <button type="button" disabled={pending} onClick={() => setConfirm({ action: "enable", name: row.name })}>{tr("共享", "Share")}</button>}
          {row.managed && <button type="button" disabled={pending} onClick={() => setConfirm({ action: "restore", name: row.name })}>{tr("还原", "Restore")}</button>}
          {(row.state === "running" || row.state === "retry") && <button type="button" disabled={pending} onClick={() => void act("restart", row.name)}>{tr("重启", "Restart")}</button>}
          {row.state === "changed" && <button type="button" disabled={pending} onClick={() => setConfirm({ action: "forget", name: row.name })}>{tr("保留当前配置", "Keep current config")}</button>}
        </div>
      </li>)}</ul>
    </section>;
  }
  ctx.slots.add("island.page/v1", { id: "servers", title: TITLE, component: Page });
}
