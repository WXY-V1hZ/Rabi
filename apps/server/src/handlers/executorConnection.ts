import { executorConnectionPath } from "@rabi/contracts";
import { Effect, Layer, Stream } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiSecurity } from "effect/http-api";
import { Socket } from "effect/socket";
import { DeviceAuthService } from "../services/DeviceAuth.ts";

export const ExecutorConnection = Layer.unwrap(
  Effect.gen(function* () {
    const deviceAuth = yield* DeviceAuthService;
    return HttpRouter.add("GET", executorConnectionPath, (request) =>
      Effect.gen(function* () {
        const credential = yield* HttpApiBuilder.securityDecode(HttpApiSecurity.bearer);
        yield* deviceAuth.authenticate(credential);
        const socket = yield* request.upgrade;
        yield* Stream.runDrain(Socket.toStream(socket)).pipe(Effect.ignore);
        return HttpServerResponse.empty();
      }).pipe(
        Effect.catchTags({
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
).pipe(Layer.provide(DeviceAuthService.layer));
