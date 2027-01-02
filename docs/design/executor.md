# Rabi Executor 设计

Executor 运行在用户设备上。CLI 负责设备接入和本地服务管理，daemon 负责维持云端连接，并在授权范围内执行任务。Executor 面向 macOS、Linux 和 Windows，Server 部署在 Linux 上。先在 Linux 验证完整流程，再分别适配和验证 macOS 与 Windows。 [产品需求](../../PRD.md) · [领域术语](../../GLOSSARY.md)

## 目录与职责

CLI 和 daemon 以私有 workspace 包 `@rabi/executor` 一起交付，共用 `rabi` 命令入口。两者拥有独立的进程生命周期，通过同一操作系统账号下的设备凭据衔接。出现独立安装或发布需求时，再评估拆包。 [首版仓库布局](../architecture.md#首版仓库布局)

```text
apps/executor/
  src/
    cli/          # 设备接入、凭据存储与服务管理
    daemon/       # 云端连接，设备执行待实现
```

## 跨平台运行约定

- 三个平台共用配对、连接、心跳和重连逻辑。服务托管、凭据保护和系统命令由平台适配层处理。
- daemon 以安装它的普通操作系统账号运行，不要求提权。同一台机器上的不同账号分别管理自己的服务和凭据，停止一个账号的服务不影响其他账号。
- 安装后默认在用户登录操作系统时启动 daemon。手动停止后保持停止，直到用户主动启动服务或下一次用户服务环境启动。停止操作保留登录自启设置。

## 设备接入

CLI 发起设备配对并轮询兑换，用户在 [Web 确认页](web-auth.md#设备确认页)核对账号和设备信息。服务端验证 Web 会话、记录批准结果，并在兑换时登记设备和签发设备凭据。 [Web 认证契约](../database/web-auth-db.md#http-契约)

1. 用户运行 `rabi login`。CLI 使用已有凭据的 `accessToken` 向服务端校验，成功时提示设备已绑定并结束。设备尚无本地凭据或服务端拒绝该凭据时，CLI 发起限时配对，取得确认用的短码和仅供 CLI 使用的兑换秘密。CLI 打印确认链接并尝试打开默认浏览器。通过 SSH 操作时，用户可在另一台设备上打开链接。
2. 用户在 Web 通过 GitHub 登录后回到原确认页。页面从 `GET /api/user/auth/account` 获取当前账号的 GitHub 用户名，并展示设备名和短码。设备名默认取本机 hostname，用户可在批准前修改。服务端用 `deviceId` 标识设备，同一机器上的不同操作系统账号分别登记为不同设备。 [Web 登录流程](../database/web-auth-db.md#web-登录)
3. CLI 按服务端给定的间隔轮询兑换。等待批准时继续轮询。发送兑换请求或读取成功响应的响应体时遇到传输错误，CLI 等待轮询间隔后重试同一配对。若重试最终仍无法取得凭据，CLI 提示运行 `rabi login` 重试。若 Web 设备列表已显示本次登记的设备，用户可先删除该记录再重试。收到完整的成功响应后，若 JSON 或字段不符合协议，CLI 结束登录并提示检查版本。服务端在首次成功兑换时登记设备并返回凭据。
4. CLI 保存设备凭据后请求启动 daemon。Web 从设备登记时起展示该设备，初始显示离线。若保存失败，CLI 提示运行 `rabi login` 重试。若保存成功但启动失败，CLI 保留设备凭据，并提示运行 `rabi restart`。本地服务不存在时，提示先安装 daemon 服务。 [OAuth 设备授权流程](https://www.rfc-editor.org/rfc/rfc8628.html#section-3)

配对确认页显示发起时提交的设备名。登记设备时保存用户批准的设备名，同一用户可以拥有同名设备。Web 按同一用户下保存的设备名分组，按登记时间由早到晚排序，时间相同时用 `deviceId` 固定顺序。组内序号从零开始，序号为零时显示原名，其余序号直接以括号附在名称后，例如 `studio`、`studio(1)`、`studio(2)`。删除设备后按当前列表重新编号。

### 配对 HTTP 契约

配对借鉴 RFC 8628 的浏览器确认和 CLI 轮询流程，使用 Rabi 的 JSON 契约。Executor 接口负责发起和兑换，用户接口负责预览和批准。 [共享契约](../../packages/contracts) · [HTTP 接口划分](../architecture.md#依赖关系) · [设备配对数据库设计](../database/device-pairing-db.md)

| 端点                            | JSON 请求体                                                      | 成功响应                                                                                            |
| ------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `POST /api/executor/auth/pair`  | `deviceName`                                                     | `201`，返回 `userCode`、`deviceCode`、`expiresInSeconds`、`pollIntervalSeconds`                     |
| `POST /api/executor/auth/token` | `deviceCode`                                                     | `200`，待批准时返回 `status: "pending"`。成功兑换时返回 `status: "ok"`、`deviceId` 和 `accessToken` |
| `GET /api/executor/auth/check`  | 无，使用 Bearer 设备凭据                                         | `200`，返回 `deviceId`                                                                              |
| `POST /api/user/device/preview` | `userCode`                                                       | `200`，返回待批准配对的 `deviceName`                                                                |
| `POST /api/user/device/approve` | `userCode`、用户确认的 `deviceName`、页面账号的 `expectedUserId` | `204`，响应体为空                                                                                   |

- 确认链接使用服务端地址下的 `/device/auth?userCode=…`。服务端在每次预览和批准时验证当前 Web 会话。预览只对有效且待批准的配对返回发起时的设备名。首次批准需在配对仍有效且待批准时完成，服务端以批准请求的会话确定批准账号，并记录批准时提交的设备名。
- 配对有效期内，同一账号用相同的设备名重发批准仍返回 `204`，CLI 已领取设备凭据时也适用。服务端比较去掉首尾空白后的设备名。由其他账号或使用不同设备名重发批准时返回 `404`，已有批准记录保持原样。首次兑换根据批准记录登记设备，配对兑换成功后再次请求兑换返回 `404`。
- `userCode` 由八位随机的大写英文字母或数字组成，在同时有效的配对中保持唯一。HTTP 请求和确认链接使用 `ABCD1234` 格式，确认页显示为 `ABCD-1234`。
- `deviceName` 去掉首尾空白后须为 1 至 100 个字符。配对有效期和最短轮询间隔以秒为单位，由服务端下发，默认分别为 600 秒和 5 秒。
- 用户点击「添加设备」才提交批准。取消或关闭页面后，未批准的配对等待至过期。CLI 支持按 `Ctrl+C` 停止本地轮询。

| 响应                     | 条件                                                                                                   | 客户端行为                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `400 Bad Request`        | 请求体无效，例如设备名留空或缺少所需的码                                                               | Web 提示修正输入。CLI 报告请求无效并结束命令                            |
| `401 Unauthorized`       | Web 会话缺失或已过期，或服务端拒绝设备凭据                                                             | Web 引导用户登录后回到确认页。`rabi login` 在设备凭据被拒绝后发起新配对 |
| `404 PairingUnavailable` | CLI 兑换码查不到、已过期或已兑换。Web 短码查不到、已过期或配对已批准，符合幂等规则的重复批准返回 `204` | CLI 停止轮询并提示运行 `rabi login` 重试。Web 提示本次配对已不可用。    |
| `409 AccountChanged`     | 批准请求的 `expectedUserId` 与当前 Web 会话账号不一致，配对保持不变                                    | Web 丢弃编辑过的设备名，重新获取账号和配对信息，由用户再次确认。        |

预览和批准的 `400` 和 `401` 响应体为空。`404` 的 JSON 响应体为 `{ "_tag": "PairingUnavailable" }`。`409` 的 JSON 响应体为 `{ "_tag": "AccountChanged" }`。

## 凭据与进程

服务端为每台设备随机签发独立的 `accessToken`，设备删除前可复用。CLI 将 `deviceId` 和 `accessToken` 原子保存到 `~/.rabi/credential.json`，限制其他普通账号读取或修改凭据。Linux 和 macOS 使用 `0600` 文件权限，Windows 使用访问控制列表。凭据文件格式错误或无法读取时，`rabi login` 报错并退出。

daemon 以同一账号读取设备凭据，缺少凭据时提示运行 `rabi login` 并退出。

| 配置              | 含义                                            | 默认值                  |
| ----------------- | ----------------------------------------------- | ----------------------- |
| `RABI_SERVER_URL` | 服务端地址，配对使用其指定的 HTTP 或 HTTPS 协议 | `http://localhost:3000` |

`rabi daemon` 以前台进程运行。安装时记录当前 Node 和 CLI 的绝对路径以及服务端地址，移动项目、切换 Node 安装路径或更换地址后需要重新安装。用户服务不保存访问令牌。Linux 使用 `systemd --user`，macOS 使用 [LaunchAgent](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html)，Windows 使用[当前用户的登录计划任务](https://learn.microsoft.com/en-us/powershell/module/scheduledtasks/new-scheduledtaskprincipal)。启用 lingering 后，用户服务可在开机时启动并在最后一个 SSH 会话退出后继续运行。此时重新连接 SSH 不会重新启动已手动停止的服务，可用 `rabi restart` 恢复。 [systemd 用户服务生命周期](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html)

| 命令             | 行为                                                 |
| ---------------- | ---------------------------------------------------- |
| `rabi install`   | 安装或更新用户服务，启用登录自启并请求立即启动       |
| `rabi uninstall` | 停止并移除用户服务，保留设备凭据                     |
| `rabi restart`   | 使用已保存的凭据重启 daemon，服务停止时直接启动      |
| `rabi stop`      | 停止 daemon，保留凭据                                |
| `rabi status`    | 查看设备凭据是否已保存，以及本地服务的加载和运行状态 |

CLI 通过平台适配层判断本地服务是否存在，Linux 依据 systemd 报告的加载状态。服务不存在时，`restart` 和 `stop` 跳过操作，查询、重启和停止均给出对应提示并以非零退出。服务查询失败时，CLI 给出诊断命令。`status` 读取设备凭据失败时，提示实际读取的文件路径。设备在线状态通过 Web 查看。

## 连接与在线状态

- daemon 通过 `GET /api/executor/connect` 主动发起 WSS 连接，通过 `Authorization: Bearer <accessToken>` 提交凭据。服务端验证成功后返回 `101 Switching Protocols` 并登记在线，凭据被拒绝时返回 `401`。凭据有效但未请求升级的普通 HTTP 请求返回 `400`。 [WebSocket 握手鉴权](https://www.rfc-editor.org/rfc/rfc6455.html#section-4.2.2)
- 服务端默认每 15 秒发送一次带序号的 WebSocket `Ping`，daemon 通过 `Pong` 原样返回载荷。到下一次发送时仍未收到匹配的回复，服务端断开该连接。过期的回复不能延长连接寿命。首版由单个 Server 进程在内存中维护每台设备的当前连接。新连接握手成功后接替旧连接，服务端用关闭码 `4001` 通知旧连接。收到该关闭码的 daemon 停止自动重连，避免多个进程反复抢占。只有当前连接关闭或超时才会将设备标为离线。Web 从服务端获取设备在线状态。 [WebSocket Ping/Pong](https://www.rfc-editor.org/rfc/rfc6455.html#section-5.5.2)
- 连接关闭或 45 秒未收到心跳时，daemon 复用凭据重连。首次等待 1 秒，连续握手失败时等待时间翻倍，最长 30 秒，成功后重置。用户删除设备后，服务端使用关闭码 `4002` 关闭该设备的当前连接，并拒绝使用旧凭据的后续握手。daemon 收到明确的凭据拒绝时停止重连，提示用户重新接入。

WSS 消息契约由共享契约包维护。 [共享契约](../architecture.md#依赖关系)

## 设备管理

Web 的 `/devices` 页面受会话保护，前台每三秒通过 `GET /api/user/device/list` 刷新当前账号的设备名称、设备 ID 和在线状态。设备 ID 在同名设备重新编号后保持不变。

用户确认删除后，`POST /api/user/device/remove` 接收 `expectedUserId` 和 `deviceId`。账号发生变化时返回 `409`。服务端只删除当前账号的设备，并立即断开其连接。重复删除或目标不属于本账号均返回 `204`，不泄露其他账号的设备信息。远程删除不卸载本机服务。

## 首版验收

- 配对成功兑换但响应丢失时，CLI 再次兑换收到 `404`，服务端只有一条设备记录。CLI 提示运行 `rabi login` 重试。
- CLI 收到设备凭据但保存失败时，提示运行 `rabi login` 重试。只有保存成功才请求启动 daemon。
- 无效凭据无法上线。设备临时断网后显示离线，重连后恢复在线。旧连接迟到的关闭事件不影响当前连接。
- 已配对用户登录操作系统后，设备自动上线，无需打开 CLI 或 Web。Linux 启用 lingering 后，退出最后一个 SSH 会话仍可保持在线。
- 停止服务后设备离线，重启服务使用原凭据重新上线。服务正在运行时，重启命令会替换 daemon 进程并重新建立连接。
- 用户在 Web 删除设备后，服务端关闭该设备的现有连接，使用旧凭据的校验和握手均返回 `401`。

## 反向 RPC

设备主动连接云端，云端在鉴权后的连接上发起 RPC，设备处理调用。每条连接拥有独立的调用上下文，连接结束时释放。只有 RPC 读取业务消息。原生 WebSocket 控制帧负责心跳，只有 daemon 发起重连。替换、撤销、握手失败和超时遵循设备连接规则。

Web 继续使用 HTTP 契约。设备端和服务端需同时更新到支持相同 RPC 契约的版本。云端在 RPC 读取器就绪后才登记设备在线。连接中断时结束该连接上的等待，不能据此推断具有副作用的操作是否完成。参见[反向 RPC 验证](../research/reverse-rpc.md)。

## 远程目录浏览

用户在设备列表中选择在线设备，从运行 daemon 的系统账号主目录开始浏览，可进入子目录、返回上级或回到主目录。选择结果仅在当前页面显示，取消保留此前选择。选择器不授予 Agent 文件访问权限。

- 已登录用户通过 `POST /api/user/device/browse` 提交 `expectedUserId`、`deviceId` 和 `path`。首次或返回主目录传 `null`，后续使用设备返回的绝对路径。账号变化时拒绝请求，其他账号的设备与离线设备返回相同结果。
- 设备返回当前路径、上级路径（根目录为 `null`）和直接子目录的名称及路径。服务端会经手这些目录信息。只列出真实子目录，不列出文件与符号链接，不读取文件内容。用户可浏览系统账号可访问的目录，主目录只是起点。Windows 首版使用盘符绝对路径，不提供网络共享或盘符切换入口。
- 每个请求仅匹配当前连接上的对应响应。等待超过 10 秒、断线、连接被替换或凭据被撤销时结束等待。无权访问、路径无效、目录消失、结果过大和设备繁忙均提供可识别的失败原因。

## 后续执行能力

设备接入后，daemon 在已授权的路径内执行请求，并按请求标识记录和回传执行状态、退出结果及允许上传的输出。重连时补报或核实结果。同一请求至多启动一次。结果无法核实时，任务进入待确认状态，服务端暂停依赖该结果的后续步骤。 [首版验收](../../PRD.md#首版验收) · [后端与 Harness 的职责](../adr/0002-backend-owns-task-resumption.md)
