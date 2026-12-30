import { connectionReplacedCode, executorConnectionPath } from "@rabi/contracts";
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
        const close = writer
          .write(new Socket.CloseEvent(connectionReplacedCode, "Connection replaced"))
          .pipe(Effect.ignore);
        yield* connections.register(deviceId, close);
        return yield* Effect.forever(reader.pull);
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
