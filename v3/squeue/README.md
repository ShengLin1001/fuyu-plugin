# 作业队列 / Job queue

在岛上看自己在 Slurm 中排队和运行的作业。收起条汇总状态，展开「作业队列」后按电脑分组；点开一条作业可看 ID、分区、CPU/GPU、开始时间、排队原因和完整工作目录。

- 查询浮屿「设置 → AI Agent → 远程电脑」里勾选的主机。已配置在 OpenSSH 里的主机使用现有密钥、别名和跳板。先确认并保存这些主机的 SSH 公钥；插件不弹密码框、不接受未知公钥、不重复建隧道。对于直接在浮屿以地址添加的主机，插件只读浮屿的远程电脑配置以取得地址、端口和用户名，服务 API 只提供名称。
- 只运行 `squeue -u <当前登录用户>`，不提交、取消或修改作业，不在远程存文件。也会查询已经在运行的默认 WSL 发行版，前提是里面装了 `squeue`；不会为查询主动启动一个停止的发行版。
- 正常每 60 秒查询一次。某台失败时每 10 秒重试，最多 99 次，再回到 60 秒间隔，其他电脑不受影响。失败会标出来，保留上次成功的结果；只有查询正常退出且响应可解析，才会显示队列为空。

需要 Windows 版浮屿 0.3.11 或更新版本，以及 Windows OpenSSH 客户端。远端命令通过登录 shell 运行，能访问该用户登录时的 Slurm 环境。浮屿的 `agents/v1` 不可用时，不会继续连远程电脑。

## English

See your own Slurm jobs grouped by computer, with totals on the collapsed island. The plugin queries only the remote hosts selected in Fuyu and the default WSL distribution if already running and equipped with `squeue`. It uses existing OpenSSH credentials and verified host keys; it neither writes to remote systems nor opens extra forwards. Failed queries keep the last good rows and retry every ten seconds, up to 99 times before returning to the minute interval. Requires Fuyu 0.3.11+ on Windows and Windows OpenSSH for remote queries.

Development: `npm ci --ignore-scripts`, `npm test`, `npm run check`, `npm run package`. Automated tests use fake query results and never connect to an SSH host.
