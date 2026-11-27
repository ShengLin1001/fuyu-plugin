import type { Context } from "fuyu-plugin";
import { useEffect, useState } from "react";
import { INITIAL, TITLE, TOPIC, counts, type State } from "./queue.ts";
import "./styles.css";

const zhLocale = () => (document.documentElement.lang || navigator.language).toLowerCase().startsWith("zh");
const states = ["R", "PD", "CG", "other"] as const;
const labels = { R: ["运行", "Running"], PD: ["排队", "Pending"], CG: ["收尾", "Completing"], other: ["其他", "Other"] };
const summary = (total: ReturnType<typeof counts>) => `R${total.R} · PD${total.PD} · CG${total.CG}${total.other ? ` · +${total.other}` : ""}`;

export default function apply(ctx: Context) {
  function useQueue() {
    const [state, setState] = useState(INITIAL);
    useEffect(() => {
      let active = true;
      const take = (next: State) => { if (active) setState((old) => next.revision >= old.revision ? next : old); };
      const off = ctx.host.on(TOPIC, take);
      void ctx.host.call<State>("get").then(take, () => {
        if (active) setState((old) => old.revision ? old : { ...old, loading: false, hostsUnavailable: true });
      });
      return () => { active = false; void off(); };
    }, []);
    return state;
  }
  function Page() {
    const zh = zhLocale();
    const tr = (cn: string, en: string) => zh ? cn : en;
    const { sources, hostsUnavailable, loading } = useQueue();
    const [refreshFailed, setRefreshFailed] = useState(false);
    const fields = [["id", tr("作业 ID", "Job ID")], ["partition", tr("分区", "Partition")], ["nodes", tr("节点数", "Nodes")], ["cpus", "CPU"], ["gres", tr("通用资源（含 GPU）", "Generic resources (incl. GPUs)")], ["submit", tr("提交时间", "Submitted")], ["start", tr("开始时间（排队中为预计值）", "Start (estimated if pending)")], ["reason", tr("原因 / 节点列表", "Reason / nodelist")], ["workdir", tr("工作目录", "Working directory")]] as const;
    return <section className="queue" aria-label={tr(TITLE["zh-CN"], TITLE.en)}>
      <header><strong>{tr("我的 Slurm 作业", "My Slurm jobs")}</strong><button type="button" onClick={() => { setRefreshFailed(false); void ctx.host.call("refresh").catch(() => setRefreshFailed(true)); }}>{tr("刷新", "Refresh")}</button></header>
      {(hostsUnavailable || refreshFailed) && <p role="status">{tr("读不到远程电脑列表或宿主状态，保留已有读数。", "Could not reach the host list or plugin host. Previous readings are retained.")}</p>}
      {!sources.length && <p role="status">{loading ? tr("正在查询…", "Checking…") : tr("还没有队列结果。首次查询可能需要一分钟。", "No queue results yet. The first query can take a minute.")}</p>}
      {sources.map((source) => <details className="queue__host" key={source.id} open>
        <summary><strong>{source.label}</strong> <span>{source.jobs ? summary(counts(source.jobs)) : "—"}</span></summary>
        {source.error && <p role="status">{source.error === "timeout" ? tr("查询超时", "Query timed out") : tr("查询失败", "Query failed")} · {source.jobs ? `${tr("上次成功", "Last success")} ${new Date(source.checkedAt).toLocaleTimeString(zh ? "zh-CN" : "en", { hour: "2-digit", minute: "2-digit" })}` : tr("尚无可用结果", "No successful results yet")}</p>}
        {source.jobs?.length === 0 && <p>{tr("没有排队或运行的作业。", "No jobs in the queue.")}</p>}
        {source.jobs?.map((job) => <details className="queue__job" key={job.id}>
          <summary><span className="queue__state">{job.state}</span> <strong title={job.name}>{job.name}</strong> <span>{job.state === "PD" ? job.reason : `${job.elapsed} / ${job.limit}`}</span>
            <small title={job.workdir}>{job.workdir.split("/").slice(-3).join("/")}</small></summary>
          <dl>{fields.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{job[key] || "—"}</dd></div>)}</dl>
        </details>)}
      </details>)}
    </section>;
  }
  function Collapsed() {
    const { sources, hostsUnavailable } = useQueue();
    if (!sources.length && !hostsUnavailable) return null;
    const total = counts(sources.flatMap(({ jobs }) => jobs ?? []));
    const sum = states.reduce((n, key) => n + total[key], 0);
    const errors = sources.filter(({ failedSince }) => failedSince > 0);
    const warning = hostsUnavailable || errors.some(({ failedSince }) => Date.now() - failedSince >= 300_000);
    const label = states.map((key) => `${labels[key][zhLocale() ? 0 : 1]} ${total[key]}`).join(" · ");
    const tooltip = [label, ...errors.map(({ label, failedSince }) => {
      const minutes = Math.max(0, Math.floor((Date.now() - failedSince) / 60_000));
      return zhLocale() ? `${label}：查询失败 ${minutes} 分钟` : `${label}: query failed for ${minutes} min`;
    }), ...(hostsUnavailable ? [zhLocale() ? "远程电脑列表不可用" : "Remote host list unavailable"] : [])].join(" / ");
    let cursor = 0;
    const stops = states.flatMap((state) => {
      if (!total[state]) return [];
      const from = cursor;
      cursor += total[state] * 100 / sum;
      return [`var(--queue-${state}) ${from}% ${cursor}%`];
    });
    return <span className="queue-bar" title={tooltip} aria-label={label}>
      <span
        aria-hidden="true"
        className={sum > 0 ? "queue-bar__ring" : "queue-bar__ring queue-bar__ring--empty"}
        style={sum > 0 ? { background: `conic-gradient(${stops.join(",")})` } : undefined}
      />
      {warning && <strong className="queue-bar__warning" aria-label={zhLocale() ? "查询异常" : "Query warning"}>!</strong>}
    </span>;
  }
  ctx.slots.add("island.page/v1", { id: "jobs", title: TITLE, component: Page });
  ctx.slots.add("island.collapsed/v1", { id: "queue", label: TITLE, hideable: true, opens: "jobs", component: Collapsed });
}
