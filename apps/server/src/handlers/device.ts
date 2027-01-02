import { CurrentUserId, AccountChanged, RabiApi, type UserId } from "@rabi/contracts";
import { Effect, Layer } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { DevicePairing } from "../services/DevicePairing.ts";
import { DeviceManagement } from "../services/DeviceManagement.ts";
import { WebSessionAuthLayer } from "../midwares.ts";
import { databaseResponse } from "../http/database.ts";

const confirmedAccount = (expected: typeof UserId.Type) =>
  CurrentUserId.pipe(
    Effect.filterOrFail(
      (id) => id === expected,
      () => new AccountChanged({}),
    ),
  );

export const DeviceHandlers = HttpApiBuilder.group(RabiApi, "device", (handlers) =>
  Effect.gen(function* () {
    const devices = yield* DeviceManagement;
    const pairing = yield* DevicePairing;
    return handlers.handleAll({
      list: () => Effect.flatMap(CurrentUserId, devices.list).pipe(databaseResponse),
      browse: ({ payload }) =>
        confirmedAccount(payload.expectedUserId).pipe(
          Effect.flatMap((id) => devices.browse(id, payload.deviceId, payload.path)),
          databaseResponse,
        ),
      remove: ({ payload }) =>
        confirmedAccount(payload.expectedUserId).pipe(
          Effect.flatMap((id) => devices.remove(id, payload.deviceId)),
          databaseResponse,
        ),
      preview: ({ payload }) => pairing.preview(payload.userCode).pipe(databaseResponse),
      approve: ({ payload }) =>
        confirmedAccount(payload.expectedUserId).pipe(
          Effect.flatMap((id) => pairing.approve(id, payload.userCode, payload.deviceName)),
          databaseResponse,
        ),
    });
  }),
).pipe(Layer.provide([DeviceManagement.layer, DevicePairing.layer, WebSessionAuthLayer]));
