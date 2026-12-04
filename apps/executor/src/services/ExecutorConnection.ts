import { NodeWS } from "@effect/platform-node";
import { Console, DateTime, Effect, Option, Redacted, Schema } from "effect";
import { Socket } from "effect/socket";
import {
  ExecutorHeartbeat,
  ExecutorId,
  executorConnectionPath,
  executorConnectionReplaced,
  executorIdHeader,
} from "protocol";
import { BaseError } from "protocol/errors";

class ExecutorCredentialRejected extends BaseError<"ExecutorCredentialRejected"> {
  constructor() {
    super(
      "ExecutorCredentialRejected",
      "Executor 连接凭据已失效，请重新运行 rabi login",
    );
  }
}

const isExecutorId = Schema.is(ExecutorId);
const decodeHeartbeat = Schema.decodeUnknownOption(ExecutorHeartbeat);
const encodeHeartbeat = Schema.encodeSync(ExecutorHeartbeat);

type ConnectionEnd =
  | { readonly type: "replaced" }
  | { readonly type: "retry"; readonly receivedPing: boolean };

const awaitPing = Effect.fnUntraced(function* (reader: Socket.Reader) {
  while (true) {
    const frames = yield* reader.pull;
    for (const frame of frames) {
      const message = decodeHeartbeat(frame);
      if (Option.isSome(message) && message.value.type === "ping") {
        return message.value.sequence;
      }
    }
  }
});

const connect = Effect.fnUntraced(function* (
  url: URL,
  executorId: string,
  token: Redacted.Redacted<string>,
) {
  let upgradeStatus: number | undefined;
  let receivedPing = false;
  const socket = yield* Socket.fromWebSocket(
    Effect.acquireRelease(
      Effect.sync(() => {
        const websocket = new NodeWS.WebSocket(url, {
          headers: {
            [executorIdHeader]: executorId,
            authorization: `Bearer ${Redacted.value(token)}`,
          },
          followRedirects: false,
          maxPayload: 64 * 1024,
        });
        websocket.once("unexpected-response", (_request, response) => {
          upgradeStatus = response.statusCode;
          websocket.terminate();
        });
        return websocket;
      }),
      (websocket) => Effect.sync(() => websocket.terminate()),
    ),
  );

  return yield* Effect.gen(function* () {
    const reader = yield* socket.reader;
    const writer = yield* socket.writer;
    yield* Console.log("Executor 已连接 Server");

    while (true) {
      const ping = yield* awaitPing(reader).pipe(
        Effect.timeoutOption("20 seconds"),
      );
      if (Option.isNone(ping)) return { type: "retry", receivedPing } as const;
      yield* writer.write(
        encodeHeartbeat({ type: "pong", sequence: ping.value }),
      );
      receivedPing = true;
    }
  }).pipe(
    Effect.scoped,
    Effect.catchTag(
      "SocketError",
      ({
        reason,
      }): Effect.Effect<ConnectionEnd, ExecutorCredentialRejected> => {
        if (upgradeStatus === 401 || upgradeStatus === 403) {
          return Effect.fail(new ExecutorCredentialRejected());
        }
        if (
          reason._tag === "SocketCloseError" &&
          reason.code === executorConnectionReplaced
        ) {
          return Effect.succeed({ type: "replaced" });
        }
        return Effect.succeed({ type: "retry", receivedPing });
      },
    ),
  );
});

/** 使用已保存的凭据保持前台连接。凭据失效时失败，被新连接接管时正常结束。 */
export const maintainExecutorConnection = Effect.fnUntraced(
  function* (credential: {
    readonly serverUrl: URL;
    readonly executorId: string;
    readonly accessToken: Redacted.Redacted<string>;
    readonly expiresAt: DateTime.Utc;
  }) {
    if (
      !isExecutorId(credential.executorId) ||
      !/^[A-Za-z0-9_-]+$/.test(Redacted.value(credential.accessToken))
    ) {
      return yield* new ExecutorCredentialRejected();
    }

    const url = new URL(executorConnectionPath, credential.serverUrl.origin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    let retryDelay = 1_000;

    while (true) {
      const now = yield* DateTime.now;
      if (DateTime.isGreaterThanOrEqualTo(now, credential.expiresAt)) {
        return yield* new ExecutorCredentialRejected();
      }

      const result = yield* connect(
        url,
        credential.executorId,
        credential.accessToken,
      );
      if (result.type === "replaced") {
        yield* Console.log("Executor 连接已被新连接接管");
        return;
      }

      if (result.receivedPing) retryDelay = 1_000;
      yield* Console.log(`Executor 连接中断，${retryDelay / 1_000} 秒后重连`);
      yield* Effect.sleep(retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30_000);
    }
  },
);
