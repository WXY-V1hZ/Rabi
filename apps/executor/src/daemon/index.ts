import { ConnectionFailed, reconnectPolicy } from "./reconnect.ts";
import { serveDevice } from "./rpc.ts";
import { WebSocket } from "@effect/platform-node/NodeWS";
import {
  connectionReplacedCode,
  credentialRevokedCode,
  InvalidDeviceCredential,
} from "@rabi/contracts";
import { Console, Effect, Option, Redacted } from "effect";
import { toCliError } from "../cli/errors.ts";
import { CredentialStore } from "../cli/services/CredentialStore.ts";
import { ExecutorConfig } from "../config.ts";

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
    const { connectionUrl } = yield* ExecutorConfig;
    const store = yield* CredentialStore;
    const credential = yield* store.load;
    if (Option.isNone(credential)) return yield* toCliError("未找到设备凭据，请运行 rabi login")();
    yield* connect(connectionUrl, credential.value.accessToken).pipe(Effect.retry(reconnectPolicy));
    yield* Console.log("连接已由新的 daemon 接替");
  },
  Effect.catchTags({
    CredentialStoreError: (error) =>
      toCliError(`读取设备凭据失败，请检查 ${error.path} 的格式和读取权限`)(error),
    InvalidDeviceCredential: toCliError("设备凭据已失效，请运行 rabi login"),
  }),
);
