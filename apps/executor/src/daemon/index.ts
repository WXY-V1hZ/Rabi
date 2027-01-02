import { serveDevice } from "./rpc.ts";
import { WebSocket } from "@effect/platform-node/NodeWS";
import {
  connectionReplacedCode,
  credentialRevokedCode,
  executorConnectionPath,
  InvalidDeviceCredential,
} from "@rabi/contracts";
import { Console, Data, Effect, Option, Redacted } from "effect";
import { toCliError } from "../cli/errors.ts";
import { CredentialStore } from "../cli/services/CredentialStore.ts";
import { ExecutorConfig } from "../config.ts";

class ConnectionFailed extends Data.TaggedError("ConnectionFailed")<{ connected: boolean }> {}

function connect(url: URL, token: Redacted.Redacted<string>) {
  return Effect.callback<void, ConnectionFailed | InvalidDeviceCredential>((resume) => {
    let connected = false;
    const failed = () => Effect.fail(new ConnectionFailed({ connected }));
    const socket = new WebSocket(url, {
      headers: { authorization: `Bearer ${Redacted.value(token)}` },
      handshakeTimeout: 10_000,
      maxPayload: 256 * 1024,
    });
    let heartbeat: NodeJS.Timeout | undefined;
    socket.once("open", () => {
      connected = true;
      // RPC 的读取器接管消息后会恢复读取，避免丢失握手后立即到达的请求。
      socket.pause();
      heartbeat = setTimeout(() => socket.terminate(), 45000);
      const closed = new Promise<number>((resolve) => socket.once("close", resolve));
      resume(
        Effect.gen(function* () {
          yield* serveDevice(socket);
          const code = yield* Effect.promise(() => closed);
          if (code === credentialRevokedCode) return yield* new InvalidDeviceCredential({});
          if (code !== connectionReplacedCode) return yield* failed();
        }).pipe(Effect.scoped, Effect.ensuring(Effect.sync(() => socket.terminate()))),
      );
      console.log("设备已连接");
    });
    socket.on("ping", () => heartbeat?.refresh());
    socket.once("unexpected-response", (_, response) => {
      resume(
        Effect.fail(
          response.statusCode === 401
            ? new InvalidDeviceCredential({})
            : new ConnectionFailed({ connected }),
        ),
      );
      response.destroy();
      socket.terminate();
    });
    socket.on("error", () => {
      socket.terminate();
      resume(failed());
    });
    socket.once("close", () => {
      clearTimeout(heartbeat);
      if (!connected) resume(failed());
    });
    return Effect.sync(() => socket.terminate());
  });
}

export const runDaemon = Effect.fn("executor.daemon")(
  function* () {
    const { serverUrl } = yield* ExecutorConfig;
    const store = yield* CredentialStore;
    const credential = yield* store.load;
    if (Option.isNone(credential)) return yield* toCliError("未找到设备凭据，请运行 rabi login")();
    if (
      !["http:", "https:"].includes(serverUrl.protocol) ||
      serverUrl.username ||
      serverUrl.password
    ) {
      return yield* toCliError("请将 RABI_SERVER_URL 设为不含凭据的 HTTP 或 HTTPS 地址")();
    }
    const url = new URL(executorConnectionPath, serverUrl);
    url.protocol = serverUrl.protocol === "https:" ? "wss:" : "ws:";
    let delay = 1000;
    while (true) {
      const failure = yield* connect(url, credential.value.accessToken).pipe(
        Effect.as(Option.none<ConnectionFailed>()),
        Effect.catchTag("ConnectionFailed", (error) => Effect.succeedSome(error)),
      );
      if (Option.isNone(failure)) break;
      if (failure.value.connected) delay = 1000;
      yield* Console.warn(`连接中断，${delay / 1000} 秒后重试`);
      yield* Effect.sleep(delay);
      delay = Math.min(delay * 2, 30000);
    }
    yield* Console.log("连接已由新的 daemon 接替");
  },
  Effect.catchTags({
    CredentialStoreError: (error) =>
      toCliError(`读取设备凭据失败，请检查 ${error.path} 的格式和读取权限`)(error),
    InvalidDeviceCredential: toCliError("设备凭据已失效，请运行 rabi login"),
  }),
);
