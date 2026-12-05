# Rabi Executor 设计

Executor 使用 Node.js 和 Effect，运行在用户设备上。CLI 负责接入和服务控制，daemon 负责维持云端连接，并在后续接收执行请求。首版先跑通 Linux 上的设备接入、在线状态和断网重连。 [产品需求](../PRD.md) · [领域术语](../GLOSSARY.md)

## 开发现状

开发时可从仓库根目录运行 `pnpm cli --help` 查看已注册的 `login`、`status`、`restart` 和 `stop`。`login` 以固定数据演示配对流程，其余命令只打印占位信息。真实配对、凭据持久化、daemon 托管和 WSS 连接待实现。 [CLI 命令树](../apps/executor/src/cli/index.ts) · [登录流程](../apps/executor/src/cli/login.ts)

## 设备接入

1. 用户运行 `rabi login`。CLI 通过 HTTPS 发起短时配对，获得验证网址、短码和仅供 CLI 使用的兑换秘密。CLI 尝试打开浏览器，并始终打印网址和短码，方便通过 SSH 操作时在另一台机器上确认。
2. Web 要求用户登录并回到确认页，展示当前账号、设备名和短码。用户核对后点击「添加设备」。设备名默认可取 hostname，服务端用 `deviceId` 标识设备。同一机器上的不同操作系统账号分别接入时，各自拥有一条设备记录。
3. CLI 用兑换秘密按服务端给定的间隔轮询。首次成功兑换时，server 登记设备并返回 `deviceId` 和 `accessToken`。同一个已批准的配对请求在有效期内重试时返回原结果。过期后 CLI 提示重新运行 `rabi login`。
4. CLI 保存凭据，请求启动 daemon，随后返回。Web 从设备登记时起展示该设备，初始显示「离线」。启动失败时，CLI 提示设备已添加，可用 `rabi restart` 重试。 [OAuth 设备授权流程](https://www.rfc-editor.org/rfc/rfc8628.html#section-3)

## 凭据与进程

首版用单一 `accessToken` 验证设备连接。它由 server 为单台设备随机签发，撤销前可长期复用。配对有效期仅约束凭据的兑换。Linux 首版由 CLI 将凭据原子写入当前操作系统账号下权限为 `0600` 的文件，daemon 以同一账号读取。缺少凭据时，daemon 提示运行 `rabi login` 并退出。

`rabi daemon` 以前台进程形式运行，由 `systemd --user` 托管。启用 lingering 后，退出最后一个 SSH 会话时 daemon 继续运行。开机自启放到下一阶段。 [systemd 用户服务生命周期](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html)

| 命令           | 行为                                               |
| -------------- | -------------------------------------------------- |
| `rabi restart` | 使用已保存的凭据重启 daemon，daemon 停止时直接启动 |
| `rabi stop`    | 停止 daemon，保留凭据                              |
| `rabi status`  | 查看是否已接入及当前运行和连接状态                 |

## 连接与在线状态

- Daemon 主动发起 WSS 连接，在 HTTP 升级请求中发送 `Authorization: Bearer <accessToken>`。Server 验证凭据后返回 `101 Switching Protocols` 并登记在线。凭据无效时返回 `401`。 [WebSocket 握手鉴权](https://www.rfc-editor.org/rfc/rfc6455.html#section-4.2.2)
- 连接建立后由 server 定期发送 `Ping`，daemon 响应 `Pong`。当前连接关闭或超时即离线。临时断网时 daemon 退避重连并复用凭据。Web 从服务端的设备列表接口读取在线状态。 [WebSocket Ping/Pong](https://www.rfc-editor.org/rfc/rfc6455.html#section-5.5.2)
- 每台设备只有一个当前连接。新的鉴权连接接替并关闭旧连接。关闭或超时事件只有来自当前连接时才清除在线状态。
- 用户在 Web 撤销凭据时，server 关闭当前连接并拒绝后续使用该凭据的握手。Daemon 收到明确的凭据拒绝时停止重连，提示重新登录。

跨进程契约归 `packages/contracts`。具体 HTTP 路由、消息 Schema、配对有效期、心跳和重连参数在实现时确定。 [共享契约](architecture.md#依赖关系)

## 实现顺序与验收

1. **WSS 与状态。** 用开发数据预置设备和凭据，在 server 进程内按 `deviceId` 管理当前连接。验证无效凭据返回 `401`、断网后离线并能重连、迟到的旧连接关闭事件不会把新连接标为离线。
2. **Web 配对与 CLI。** 建议在同一事务中登记设备并保存兑换结果。长期凭据可只存摘要，在配对有效期内短期加密保存原始兑换结果。模拟提交后响应丢失，确认重试返回原凭据且只有一条设备记录。
3. **Linux 托管。** 验证 `rabi login` 返回后 daemon 能独立上线，退出最后一个 SSH 会话后仍在线。运行 `rabi stop` 后设备离线，再运行 `rabi restart` 时使用原凭据上线。daemon 已运行时执行 `rabi restart`，应重启进程并重新连接。Web 撤销凭据后，当前连接关闭。

## 后续执行能力

工作区授权在设备接入后按需进行。Daemon 在授权目录启动子进程，按请求标识记录并回传执行状态、退出结果及允许上传的输出。重连时按请求标识补报或核实结果。同一请求至多启动一次，无法核实时报告待确认，由 server 暂停依赖该结果的后续步骤。任务状态与接续决策归 server。 [执行确认需求](../PRD.md#首版验收) · [任务接续 ADR](adr/0002-backend-owns-task-resumption.md)
