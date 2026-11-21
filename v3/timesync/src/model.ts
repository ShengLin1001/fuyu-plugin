export const TITLE = { "zh-CN": "校时", en: "Time sync" };
export const TOPIC = "clock";
export type Settings = { timeZone: string; language: string };
export type Windows = { task: "installed" | "legacy" | "conflict" | "missing"; zone: string; automatic: boolean; server: string };
export type Action = "get" | "check" | "sync" | "install" | "remove" | "fix" | "unfix";
export type State = { windows: Windows | null; measurement: { at: number; offset: number | null } | null; fixed: string; busy: Action | null; error: Action | null; revision: number };
export const INITIAL: State = { windows: null, measurement: null, fixed: "", busy: null, error: null, revision: 0 };
export const needsSync = (offset: number | null) => offset !== null && Math.abs(offset) > 2;
