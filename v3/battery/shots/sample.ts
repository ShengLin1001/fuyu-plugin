import { METHODS, type BatteryState } from "../src/model.ts";

const state: BatteryState = {
  readings: {
    pc: { percent: 74, plugged: true, secondsLeft: -1 },
    devices: [
      { id: "000000000001", name: "AirPods Pro", percent: 40, connected: true, parts: [50, 40, 80] },
      { id: "000000000002", name: "Bluetooth Keyboard", percent: 18, connected: true, parts: null },
      { id: "000000000003", name: "Bluetooth Mouse", percent: 62, connected: false, parts: null },
    ],
  },
  failed: false,
  revision: 1,
};

export default { host: { calls: { [METHODS.get]: state, [METHODS.refresh]: state } } };
