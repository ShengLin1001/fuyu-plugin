import { type State } from "../src/model.ts";

const state: State = { available: true, busy: false, revision: 1, rows: [
  { name: "playwright", recipe: "playwright", managed: true, state: "running" },
  { name: "windows-mcp", recipe: "windows-mcp", managed: false, state: "available" },
  { name: "mobile-mcp", recipe: "mobile-mcp", managed: false, state: "available" },
  { name: "example-local-server", recipe: null, managed: false, state: "unsupported" },
] };
export default { host: { calls: { get: state, refresh: state } } };
