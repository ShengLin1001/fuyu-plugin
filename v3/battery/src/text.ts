export const TITLE = { "zh-CN": "电量", en: "Battery" };

const en = {
  pc: "This PC",
  plugged: "Plugged in",
  onBattery: "On battery",
  remaining: (hours: number, minutes: number) => hours ? `About ${hours} h ${minutes} min left` : `About ${minutes} min left`,
  connected: "Connected",
  disconnected: "Disconnected · last known level",
  unknown: "Level unavailable",
  parts: ["Left", "Right", "Case"],
  empty: "No PC battery or Bluetooth device levels to show.",
  loading: "Reading battery levels…",
  failed: "Couldn’t read battery levels.",
  stale: "Couldn’t refresh. Showing the last readings.",
};

const zh: typeof en = {
  pc: "这台电脑",
  plugged: "已接通电源",
  onBattery: "正在使用电池",
  remaining: (hours, minutes) => hours ? `约剩 ${hours} 小时 ${minutes} 分钟` : `约剩 ${minutes} 分钟`,
  connected: "已连接",
  disconnected: "未连接 · 上次读数",
  unknown: "没有电量数据",
  parts: ["左耳", "右耳", "充电盒"],
  empty: "没有可显示的电脑电池或蓝牙设备电量。",
  loading: "正在读取电量…",
  failed: "读不到电量。",
  stale: "刷新失败，显示上次读数。",
};

export function batteryText() {
  return (document.documentElement.lang || navigator.language).toLowerCase().startsWith("zh")
    ? { ...zh, title: TITLE["zh-CN"] }
    : { ...en, title: TITLE.en };
}
