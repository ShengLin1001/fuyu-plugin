# 电量 / Battery

浮屿 0.3.11 及以上的 Windows 插件。收起条最多显示四格电池：先是这台电脑，再按名称排列已连接且能读到电量的蓝牙设备。悬停看名称和百分比，点开看完整列表、供电状态和剩余时间。未连接的设备只显示 Windows 保留的上次读数。

常规设备读的是 Windows 已有的数据。Windows 不上报电量的部分 AirPods，可从它们的低功耗蓝牙广播读取耳机和充电盒电量；同型号耳机在附近时，较强的信号可能来自另一副。若 Windows 拦截广播助手的运行时编译，其他电量照常显示。

插件启用时启动 Windows 自带的 PowerShell，每 20 秒读取一次，打开页面时立即刷新。没有网络请求，不连接设备，不需要管理员权限。蓝牙广播助手按需用系统编译器编译一个临时文件，载入后即清理；不在插件数据目录保存读数。

这是新版市场的 `@shenglin1001/battery`，旧的 `io.github.shenglin1001.battery` 不会自动迁过来，需要重新安装。

## English

A Windows plugin for Fuyu 0.3.11 or later. The collapsed bar shows up to four batteries, with this PC first and connected devices sorted by name. Hover for names and percentages, or open the page for all readings. Disconnected devices show their last known levels.

The plugin uses Windows’ existing readings. For some AirPods, it can also listen for Bluetooth LE battery broadcasts. If another pair of the same model is nearby, its stronger signal may be shown instead. If Windows blocks the optional broadcast helper, other readings still work.

The plugin runs Windows PowerShell while enabled. It does not connect to devices, make network requests, require administrator rights, or save battery readings. The broadcast helper is compiled only when needed, then its temporary file is removed.

## 开发 / Development

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run check
npm run package
```
