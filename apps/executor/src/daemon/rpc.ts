import type { WebSocket } from "@effect/platform-node/NodeWS";
import { DirectoryError, ExecutorRpcs } from "@rabi/contracts";
import { Effect, Layer, Semaphore, Option } from "effect";
import { NetAddress } from "effect/net";
import { RpcServer, RpcSerialization } from "effect/rpc";
import { Socket, SocketServer } from "effect/socket";
import { listDirectories } from "./directory.ts";

export const serveDevice = Effect.fnUntraced(function* (ws: WebSocket) {
  const socket = yield* Socket.fromWebSocket(Effect.succeed(ws), { disableReconnects: true });
  // 仅提供已建立的出站连接，设备不监听端口。
  const adapter = SocketServer.SocketServer.of({
    address: NetAddress.inetAddressUnsafe(NetAddress.ipv4Unspecified, 0),
    run: (handler) => handler(socket).pipe(Effect.orDie, Effect.andThen(Effect.never)),
  });
  const slots = yield* Semaphore.make(8);
  const handlers = ExecutorRpcs.toLayer({
    Browse: Effect.fnUntraced(function* ({ path }) {
      const result = yield* Effect.promise((signal) => listDirectories(path, signal)).pipe(
        slots.withPermitsIfAvailable(1),
      );
      if (Option.isNone(result)) return yield* new DirectoryError({ reason: "busy" });
      if (typeof result.value === "string")
        return yield* new DirectoryError({ reason: result.value });
      return result.value;
    }),
  });
  yield* Layer.build(
    RpcServer.layer(ExecutorRpcs).pipe(
      Layer.provide(handlers),
      Layer.provide(RpcServer.layerProtocolSocketServer),
      Layer.provide(Layer.succeed(SocketServer.SocketServer)(adapter)),
      Layer.provide(RpcSerialization.layerJson),
    ),
  );
});
