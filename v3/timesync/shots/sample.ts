import { INITIAL, type State } from "../src/model.ts";

const state: State = {
  ...INITIAL,
  windows: { task: "legacy", zone: "China Standard Time", automatic: false, server: "time.windows.com" },
  measurement: { at: Date.parse("2026-11-20T09:42:00+08:00"), offset: 0.36 },
  fixed: "China Standard Time",
  revision: 1,
};
export default { host: { calls: { get: state } } };
