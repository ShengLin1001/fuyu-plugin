# MCP 常驻 / MCP keeper

让多个 Claude Code 会话共用本机已安装的 MCP 服务。打开岛上的「MCP 常驻」，找到想共享的用户级服务，点「共享」并确认。插件先启动服务，确认端口属于刚启动的进程并监听 `127.0.0.1`，再把这一项改为 HTTP。只有新会话使用新地址。

| 支持的服务 | 本机端口 |
| --- | ---: |
| Playwright（`@playwright/mcp`） | 8931 |
| Windows-MCP（`windows-mcp.exe`） | 8932 |
| mobile-mcp（`@mobilenext/mobile-mcp`） | 8933 |

npm 版只从本机已有的全局安装或 `npx` 缓存查找入口，绝不运行 `npx` 或为你下载安装。没有可用入口、配置包含监听地址或使用不支持的启动方式时，该服务不会启用。固定端口已被占用时不会杀掉占用进程。`127.0.0.1` 不向局域网开放，但本机能访问该端口的程序也可能调用服务，只在可信的电脑上开启。

## 还原及迁移

- 点「还原」可恢复原来的用户级配置并结束共享进程。停用或卸载插件前请先逐项还原，否则新会话仍会连接当前配置的 HTTP 地址。
- 从 V2 迁移前，在旧版插件中先还原共享过的条目，再启用 V3。V3 不读取 V2 的凭据，不会接管现有 HTTP 条目，也不会覆盖你后来修改的配置。
- 共享进程退出后按 5、10、20、40、60 秒退避重启。进程输出不写日志。插件通过 `claude mcp` 修改单个条目，不直接写整个 `~/.claude.json`；需要支持 `mcp add-json ... -` 从 stdin 读取配置的 Claude Code，且浮屿应从桌面启动，不要由 Claude Code 会话启动。
- 原配置可能含凭据；完整备份保存在 `secrets/v1` 对接的 Windows 凭据库。配置内容不发给岛窗口、不写插件日志，恢复时经 stdin 传给本机 Claude CLI。

需要 Windows 版浮屿 0.3.12-beta.2 或更新兼容版本。本插件不要求管理员权限。共享服务由用户自行安装和选择，插件不会从市场之外获取程序。

## English

Share locally installed Playwright, Windows-MCP and mobile-mcp processes across new Claude Code sessions. Fuyu starts a server, verifies the process owns the loopback listener, then changes only the selected user entry to HTTP. It never downloads programs, takes over occupied ports, or changes existing remote HTTP entries. The original config stays in Windows Credential Manager. Restore entries before disabling or uninstalling the plugin; if migrating from V2, restore them in V2 first. On a shared machine, remember that other local processes can reach a loopback listener.

Development: `npm ci --ignore-scripts`, `npm test`, `npm run check`, `npm run package`. Tests use synthetic config, installed-package fixtures and listener tables; they do not touch the active Claude Code configuration or run real MCP servers.
