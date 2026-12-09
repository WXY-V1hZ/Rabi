import { DeviceAuth, RabiApi } from "@rabi/contracts";
import { Effect, Layer } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

const notImplemented = () => Effect.succeed(HttpServerResponse.empty({ status: 501 }));

const DeviceAuthLayer = Layer.succeed(DeviceAuth, { bearer: notImplemented });

export const ExecutorAuthHandlers = HttpApiBuilder.group(RabiApi, "executorAuth", (handlers) =>
  handlers.handleAll({ pair: notImplemented, token: notImplemented, check: notImplemented }),
).pipe(Layer.provide(DeviceAuthLayer));
