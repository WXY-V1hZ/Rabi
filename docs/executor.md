# Rabi Executor 设计

Executor 使用 Node.js 和 Effect，运行在用户设备上。CLI 负责接入和服务控制，daemon 负责维持云端连接，并在后续接收执行请求。首版先跑通 Linux 上的设备接入、在线状态和断网重连。 [产品需求](../PRD.md) · [领域术语](../GLOSSARY.md)

## 开发现状

开发时可从仓库根目录运行 `pnpm cli --help` 查看已注册的 `login`、`status`、`restart` 和 `stop`。`login` 先读取本地凭据，读到可解码的凭据时显示「已授权」并返回。缺少凭据时，CLI 使用本机 hostname 发起配对，打印确认链接，在后台尝试打开默认浏览器，并用服务端返回的 `deviceCode` 轮询兑换。兑换成功后原子写入设备凭据。服务端配对端点、Web 确认页、daemon 启动与托管、WSS 连接待实现，`status`、`restart` 和 `stop` 仍为占位命令。 [CLI 命令树](../apps/executor/src/cli/index.ts) · [登录流程](../apps/executor/src/cli/login.ts)

`ExecutorConfig` 通过 `RABI_SERVER_URL` 读取服务端地址，默认使用 `http://localhost:3000`，并读取本机 hostname。`ApiClient` 根据该地址和共享契约构造 HTTP 客户端。`RABI_CREDENTIAL_RELATIVE_FILE_PATH` 指定设备凭据文件相对于当前账号主目录的路径，默认使用 `credential.json`。配置加载时会检查路径，支持 `.config/rabi/credential.json` 这类子目录路径。 [Executor 配置](../apps/executor/src/config.ts) · [Executor 客户端](../apps/executor/src/api.ts)

共享包已有 `ExecutorApi` 下的 `auth` group 和 `UserApi` 下的 `device` group。Executor 的请求、响应和错误 Schema 已声明，Web 的设备端点目前是占位声明。Effect 的 `.prefix()` 会作用于调用时已加入的 group 或端点，先调用 `.add()`，再应用前缀。 [Executor API](../packages/contracts/src/executor/index.ts) · [兑换端点声明](../packages/contracts/src/executor/auth/group.ts) · [Web 设备端点声明](../packages/contracts/src/user/device.ts)

## 设备接入

1. 用户运行 `rabi login`。CLI 向配置的服务端发起短时配对，获得短码和仅供 CLI 使用的兑换秘密。CLI 从服务端地址拼出带短码的确认链接，把链接打印到终端，并在后台尝试打开默认浏览器。通过 SSH 操作时，用户可以在另一台机器上打开链接。
2. Web 要求用户登录并回到确认页，从确认链接读取短码，展示当前账号、设备名和短码。设备名默认可取 hostname，用户可以在批准前修改。服务端用 `deviceId` 标识设备。同一机器上的不同操作系统账号分别接入时，各自拥有一条设备记录。
3. CLI 用兑换秘密请求兑换。等待批准时，CLI 按服务端给定的间隔继续轮询。首次成功兑换时，server 登记设备并返回 `deviceId` 和 `accessToken`。同一个已批准的配对请求在有效期内重试时返回原结果。达到有效期或收到 `PairingUnavailable` 时，CLI 提示重新运行 `rabi login` 并结束命令。
4. CLI 保存凭据，请求启动 daemon，随后返回。Web 从设备登记时起展示该设备，初始显示「离线」。启动失败时，CLI 提示设备已添加，可用 `rabi restart` 重试。 [OAuth 设备授权流程](https://www.rfc-editor.org/rfc/rfc8628.html#section-3)

### 配对 HTTP 契约

Rabi 的设备配对采用 RFC 8628 的浏览器确认和 CLI 轮询流程，使用 Rabi 自己的 JSON 契约。`packages/contracts` 用 Effect `HttpApi` 声明路由、请求、成功响应和错误，并通过 `@rabi/contracts` 根入口导出。CLI 的发起和兑换归 `ExecutorApi`，Web 确认页的预览和批准归 `UserApi`。服务端实现端点，CLI 使用生成的 `HttpApiClient`，Web 使用原生 `fetch`。 [Effect HttpApi](https://effect.website/docs/v4/api/effect/http-api/HttpApi) · [生成客户端](https://effect.website/docs/v4/api/effect/http-api/HttpApiClient)

| 端点                            | JSON 请求体                     | 成功响应                                                                                          |
| ------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------- |
| `POST /api/executor/pair`       | `deviceName`                    | `201`，返回 `userCode`、`deviceCode`、`expiresInSeconds`、`pollIntervalSeconds`                   |
| `POST /api/executor/token`      | `deviceCode`                    | `200`，待批准时只有 `status: "pending"`。兑换成功时返回 `status: "ok"`、`deviceId`、`accessToken` |
| `POST /api/user/device/preview` | `userCode`                      | `200`，返回待批准配对的 `deviceName`                                                              |
| `POST /api/user/device/approve` | `userCode`、最终的 `deviceName` | `204`，响应体为空                                                                                 |

CLI 从配置的服务端地址拼出 `/device/auth?userCode=…`。用户登录后，确认页自动预览设备名，并显示当前账号和短码。预览和批准都要求有效的 Web 会话。首次批准记录当前账号和最终设备名，首次兑换时据此登记设备。配对有效期内，同一账号用相同的设备名重发批准仍返回 `204`。CLI 重试已成功的兑换时，获得同一个 `deviceId` 和 `accessToken`。

| 响应                     | 条件                                                                                         | 客户端行为                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `400 Bad Request`        | 请求体无效，例如设备名留空或缺少所需的码                                                     | Web 提示用户修正输入。CLI 报告请求无效并结束命令                                                |
| `401 Unauthorized`       | Web 会话缺失或已过期                                                                         | Web 引导用户登录，回到确认页后重新预览                                                          |
| `404 PairingUnavailable` | CLI 兑换码查不到或已过期。Web 短码查不到、已过期，或配对已批准。原样重试批准按上文返回 `204` | CLI 停止轮询并提示重新运行 `rabi login`。Web 提示本次配对已不可用                               |
| `429 Too Many Requests`  | 请求触发限流，响应头 `Retry-After` 给出等待秒数                                              | CLI 轮询时按 `Retry-After` 和最短轮询间隔中的较长时间等待，仍在有效期内才继续。Web 提示稍后重试 |

`userCode` 由服务端从 26 个大写字母和 10 个数字中随机选取八位。同一时间有效的短码保持唯一，分配碰撞时重新生成。HTTP 请求和确认链接使用 `ABCD1234` 格式，Web 确认页显示为 `ABCD-1234`。首次批准时配对须有效且仍待批准。

`deviceName` 去掉首尾空白后须为 1 至 100 个字符。配对有效期和最短轮询间隔以秒为单位，由服务端下发，默认分别为 600 秒和 5 秒。

用户点击「添加设备」时提交批准。点击「取消」或关闭页面只退出确认页，设备配对等待至过期。用户可在 CLI 按 `Ctrl+C` 停止本地轮询。

## 凭据与进程

首版用单一 `accessToken` 验证设备连接。它由 server 为单台设备随机签发，撤销前可长期复用。配对有效期约束预览、批准和兑换。CLI 将 `deviceId` 和 `accessToken` 原子写入当前操作系统账号下权限为 `0600` 的 JSON 文件。daemon 将以同一账号读取凭据，缺少凭据时提示运行 `rabi login` 并退出。 [凭据存储](../apps/executor/src/cli/services/CredentialStore.ts)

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

跨进程契约归 `packages/contracts`。WSS 消息 Schema、心跳和重连参数在实现时确定。 [共享契约](architecture.md#依赖关系)

## 实现顺序与验收

1. **WSS 与状态。** 用开发数据预置设备和凭据，在 server 进程内按 `deviceId` 管理当前连接。验证无效凭据返回 `401`、断网后离线并能重连、迟到的旧连接关闭事件不会把新连接标为离线。
2. **Web 配对与 CLI。** 建议在同一事务中登记设备并保存兑换结果。长期凭据可只存摘要，在配对有效期内短期加密保存原始兑换结果。模拟提交后响应丢失，确认重试返回原凭据且只有一条设备记录。
3. **Linux 托管。** 验证 `rabi login` 返回后 daemon 能独立上线，退出最后一个 SSH 会话后仍在线。运行 `rabi stop` 后设备离线，再运行 `rabi restart` 时使用原凭据上线。daemon 已运行时执行 `rabi restart`，应重启进程并重新连接。Web 撤销凭据后，当前连接关闭。

## 后续执行能力

工作区授权在设备接入后按需进行。Daemon 在授权目录启动子进程，按请求标识记录并回传执行状态、退出结果及允许上传的输出。重连时按请求标识补报或核实结果。同一请求至多启动一次，无法核实时报告待确认，由 server 暂停依赖该结果的后续步骤。任务状态与接续决策归 server。 [执行确认需求](../PRD.md#首版验收) · [任务接续 ADR](adr/0002-backend-owns-task-resumption.md)
