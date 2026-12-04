/** 设备授权客户端领取令牌时提交的 `grant_type`。 */
export { DeviceCodeGrant } from "./oauth.ts";
/** Server 和客户端共用的 HTTP 契约。 */
export { RabiApi } from "./http/index.ts";
/** Executor 发起 WebSocket Upgrade 使用的端点。 */
export { executorConnectionPath } from "./executorConnection.ts";
/** Upgrade 请求中标识 Executor 实例的请求头。 */
export { executorIdHeader } from "./executorConnection.ts";
/** Server 签发的 Executor 实例标识。 */
export { ExecutorId } from "./executorConnection.ts";
/** Server 用于通知旧 daemon 结束连接且停止重连的关闭码。 */
export { executorConnectionReplaced } from "./executorConnection.ts";
/** WebSocket 文本心跳。Pong 回传对应 Ping 的序号。 */
export { ExecutorHeartbeat } from "./executorConnection.ts";
