import {
  connectionReplacedCode,
  DirectoryError,
  ExecutorRpcs,
  credentialRevokedCode,
  executorConnectionPath,
} from "@rabi/contracts";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { Deferred, Effect, Layer, Schedule } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiSecurity } from "effect/http-api";
import { Socket } from "effect/socket";
import { DeviceAuthService } from "../services/DeviceAuth.ts";
import { DeviceConnections } from "../services/DeviceConnections.ts";

export const makeExecutorClient = Effect.fnUntraced(function* (socket: Socket.Socket) {
  const ready = yield* Deferred.make<boolean>();
  const closed = yield* Deferred.make<void>();
  // 设备心跳由原生控制帧负责，只有 daemon 可以发起重连。
  const protocol = yield* RpcClient.makeProtocolSocket({
    pingInterval: "Infinity",
    retryPolicy: Schedule.recurs(0),
  }).pipe(
    Effect.provideService(Socket.Socket, socket),
    Effect.provideService(RpcSerialization.RpcSerialization, RpcSerialization.json),
    Effect.provideService(RpcClient.ConnectionHooks, {
      onConnect: Deferred.succeed(ready, true).pipe(Effect.asVoid),
      onDisconnect: Deferred.succeed(ready, false).pipe(
        Effect.andThen(Deferred.succeed(closed, undefined)),
        Effect.asVoid,
      ),
    }),
  );
  const client = yield* RpcClient.make(ExecutorRpcs).pipe(
    Effect.provideService(RpcClient.Protocol, protocol),
  );
  return { client, ready: Deferred.await(ready), closed: Deferred.await(closed) };
});

export const ExecutorConnectionWithoutDependencies = Layer.unwrap(
  Effect.gen(function* () {
    const deviceAuth = yield* DeviceAuthService;
    const connections = yield* DeviceConnections;
    return HttpRouter.add("GET", executorConnectionPath, (request) =>
      Effect.gen(function* () {
        const credential = yield* HttpApiBuilder.securityDecode(HttpApiSecurity.bearer);
        const deviceId = yield* deviceAuth.authenticate(credential);
        if (request.headers.upgrade?.toLowerCase() !== "websocket") {
          return HttpServerResponse.empty({ status: 400 });
        }
        const socket = yield* request.upgrade;
        const { client, ready, closed } = yield* makeExecutorClient(socket);
        if (!(yield* ready)) return HttpServerResponse.empty();
        const writer = yield* socket.writer;
        yield* connections.register(
          deviceId,
          (reason) =>
            writer
              .write(
                new Socket.CloseEvent(
                  reason === "replaced" ? connectionReplacedCode : credentialRevokedCode,
                  reason,
                ),
              )
              .pipe(
                Effect.tapError(() => Effect.logWarning("设备连接关闭通知发送失败", reason)),
                Effect.ignore,
              ),
          (path) =>
            client
              .Browse({ path })
              .pipe(
                Effect.catchTag("RpcClientError", () =>
                  Effect.fail(new DirectoryError({ reason: "offline" })),
                ),
              ),
        );
        // 握手期间设备可能已被删除，登记后再校验以覆盖这段时间。
        yield* deviceAuth.authenticate(credential).pipe(
          Effect.andThen(closed),
          Effect.catchTags({
            InvalidDeviceCredential: () => connections.revoke(deviceId),
            DatabaseUnavailable: () =>
              writer
                .write(new Socket.CloseEvent(1013, "retry"))
                .pipe(Effect.catch(() => Effect.logWarning("设备连接重试通知发送失败"))),
          }),
        );
        return HttpServerResponse.empty();
      }).pipe(
        Effect.scoped,
        Effect.catchTags({
          DatabaseUnavailable: () => Effect.succeed(HttpServerResponse.empty({ status: 503 })),
          InvalidDeviceCredential: () =>
            Effect.succeed(
              HttpServerResponse.empty({
                status: 401,
                headers: { "www-authenticate": 'Bearer error="invalid_token"' },
              }),
            ),
          HttpServerError: () => Effect.succeed(HttpServerResponse.empty({ status: 400 })),
        }),
      ),
    );
  }),
);

export const ExecutorConnection = ExecutorConnectionWithoutDependencies.pipe(
  Layer.provide([DeviceAuthService.layer, DeviceConnections.layer]),
);
