# 校时 / Time sync

在浮屿打开「校时」，可以查看 Windows 时钟偏差、校时任务和当前时区。插件启动时和随后每 5 分钟检测一次；从睡眠恢复时也会借由计时器间隔变化补测。无网络时每 15 秒重试，最多三次，再回到正常检测间隔。Windows 仅解锁、没有睡眠时，不单独触发检测。

## Windows 校时任务

- 插件向 Windows 配置的时间服务器（默认 `time.windows.com`）发 SNTP 请求，使用 UDP 123。检测到超过 2 秒的偏差后，只触发本插件已有的校时任务；偏差达到 1 分钟时会提醒。任务运行后重新检测，测不到时不会报「已校正」。不改 Windows 的时间服务器和时间服务配置。
- 以前装过插件自己的旧任务 `\ResyncTimeOnNetwork`，启用 V3 后可直接沿用。点「迁移」并通过 Windows 管理员确认后，任务才会移至 `\Fuyu\ResyncTimeOnNetwork`。同名但不属于本插件的任务不会覆盖或删除。
- 新安装也要通过管理员确认。计划任务只运行系统的 `net.exe start w32time` 和 `w32tm.exe /resync /rediscover`，在开机或联网时也可运行。卸载插件前，先点页面上的「卸载」移除任务；停用插件不会停用 Windows 任务。
- 「固定当前时区」只在用户选择后生效。打开 Windows「自动设置时区」时，插件不会改回固定时区。V2 的固定时区和提醒语言在 V3 不会自动导入。

需要浮屿 0.3.11 或更新版本。正常检查使用系统 PowerShell 读取 Windows 状态，不需要管理员权限；安装、迁移和卸载计划任务会弹出 UAC。

## English

See the offset from Windows’ configured time server, the resync task and the current time zone. Checks run at startup, every five minutes, and after a sleep gap. Unlocking without sleep does not trigger a separate check. An offset over two seconds can start the plugin’s scheduled task; a new SNTP reading is required before reporting a correction. An existing plugin-owned V2 task continues working until you choose to migrate it. Windows asks for administrator approval on installation, migration and removal. Remove the task before uninstalling the plugin. Fixing a time zone is optional and never overrides Windows’ automatic time zone setting.

Development: `npm ci --ignore-scripts`, `npm test`, `npm run check`, `npm run package`. Tests use a loopback SNTP peer and read Windows status without installing, starting or removing the scheduled task.
