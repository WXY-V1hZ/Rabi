import {
  connectionReplacedCode,
  DirectoryError,
  credentialRevokedCode,
  executorConnectionPath,
} from "@rabi/contracts";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiSecurity } from "effect/http-api";
import { Socket } from "effect/socket";
import { DeviceAuthService } from "../services/DeviceAuth.ts";
import { DeviceConnections } from "../services/DeviceConnections.ts";

export const ExecutorConnection = Layer.unwrap(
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
        const reader = yield* socket.reader;
        const writer = yield* socket.writer;
        const receive = yield* connections.register(
          deviceId,
          (reason) =>
            writer
              .write(
                new Socket.CloseEvent(
                  reason === "replaced" ? connectionReplacedCode : credentialRevokedCode,
                  reason,
                ),
              )
              .pipe(Effect.ignore),
          (request) =>
            writer
              .write(JSON.stringify(request))
              .pipe(Effect.mapError(() => new DirectoryError({ reason: "offline" }))),
        );
        // 握手期间设备可能已被删除，登记后再校验以覆盖这段时间。
        const valid = yield* deviceAuth.authenticate(credential).pipe(Effect.isSuccess);
        if (!valid) {
          yield* connections.revoke(deviceId);
          return HttpServerResponse.empty();
        }
        return yield* Effect.forever(
          reader.pull.pipe(
            Effect.flatMap((batch) => Effect.forEach(batch, receive, { discard: true })),
          ),
        );
      }).pipe(
        Effect.scoped,
        Effect.catchTags({
          SocketError: () => Effect.succeed(HttpServerResponse.empty()),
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
).pipe(Layer.provide([DeviceAuthService.layer, DeviceConnections.layer]));
