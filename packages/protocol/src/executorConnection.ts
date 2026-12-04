import { Schema } from "effect";

/** Executor 发起 WebSocket Upgrade 使用的端点。 */
export const executorConnectionPath = "/api/executor/connect";

/** Upgrade 请求中标识 Executor 实例的请求头。 */
export const executorIdHeader = "x-rabi-executor-id";

/** Server 签发的 Executor 实例标识。 */
export const ExecutorId = Schema.String.check(Schema.isUUID());

/** Server 用于通知旧 daemon 结束连接且停止重连的关闭码。 */
export const executorConnectionReplaced = 4001;

/** WebSocket 文本心跳。Pong 回传对应 Ping 的序号。 */
export const ExecutorHeartbeat = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.Literals(["ping", "pong"]),
    sequence: Schema.Int,
  }),
);
