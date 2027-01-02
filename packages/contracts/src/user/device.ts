import { Directory, DirectoryError, DirectoryPath } from "../shared/directory.ts";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import { AccountChanged, PairingUnavailable } from "../shared/errors.ts";
import { WebSessionAuth } from "../shared/midwares.ts";
import { DeviceId, DeviceName, UserCode, UserId } from "../shared/schemas.ts";

const pairingErrors = [HttpApiError.BadRequestNoContent, PairingUnavailable] as const;

const preview = HttpApiEndpoint.post("preview", "/preview", {
  payload: Schema.Struct({ userCode: UserCode }),
  success: Schema.Struct({ deviceName: DeviceName }),
  error: pairingErrors,
});

const approve = HttpApiEndpoint.post("approve", "/approve", {
  payload: Schema.Struct({ userCode: UserCode, deviceName: DeviceName, expectedUserId: UserId }),
  success: HttpApiSchema.NoContent,
  error: [...pairingErrors, AccountChanged],
});

const list = HttpApiEndpoint.get("list", "/list", {
  success: Schema.Struct({
    userId: UserId,
    devices: Schema.Array(
      Schema.Struct({ deviceId: DeviceId, name: Schema.String, online: Schema.Boolean }),
    ),
  }),
});

const browse = HttpApiEndpoint.post("browse", "/browse", {
  payload: Schema.Struct({
    deviceId: DeviceId,
    expectedUserId: UserId,
    path: Schema.NullOr(DirectoryPath),
  }),
  success: Directory,
  error: [HttpApiError.BadRequestNoContent, AccountChanged, DirectoryError],
});

const remove = HttpApiEndpoint.post("remove", "/remove", {
  payload: Schema.Struct({ deviceId: DeviceId, expectedUserId: UserId }),
  success: HttpApiSchema.NoContent,
  error: [HttpApiError.BadRequestNoContent, AccountChanged],
});

export const Device = HttpApiGroup.make("device")
  .add(preview, approve, list, browse, remove)
  .middleware(WebSessionAuth)
  .prefix("/device");
