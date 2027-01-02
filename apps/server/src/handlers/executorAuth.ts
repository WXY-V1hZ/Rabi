import { CurrentDeviceId, RabiApi } from "@rabi/contracts";
import { Effect, Layer } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { DevicePairing } from "../services/DevicePairing.ts";
import { DeviceAuthLayer } from "../midwares.ts";
import { databaseResponse } from "../http/database.ts";

export const ExecutorAuthHandlers = HttpApiBuilder.group(RabiApi, "executorAuth", (handlers) =>
  Effect.gen(function* () {
    const pairing = yield* DevicePairing;
    return handlers.handleAll({
      pair: ({ payload }) => pairing.start(payload.deviceName).pipe(databaseResponse),
      token: ({ payload }) => pairing.exchange(payload.deviceCode).pipe(databaseResponse),
      check: Effect.fnUntraced(function* () {
        const deviceId = yield* CurrentDeviceId;
        return { deviceId };
      }),
    });
  }),
).pipe(Layer.provide([DevicePairing.layer, DeviceAuthLayer]));
