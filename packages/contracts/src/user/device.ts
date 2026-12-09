import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import { PairingUnavailable } from "../shared/errors.ts";
import { WebPairingRateLimit, WebSessionAuth } from "../shared/midwares.ts";
import { DeviceName, UserCode } from "../shared/schemas.ts";

const pairingErrors = [HttpApiError.BadRequestNoContent, PairingUnavailable] as const;

const preview = HttpApiEndpoint.post("preview", "/preview", {
  payload: Schema.Struct({ userCode: UserCode }),
  success: Schema.Struct({ deviceName: DeviceName }),
  error: pairingErrors,
});

const approve = HttpApiEndpoint.post("approve", "/approve", {
  payload: Schema.Struct({ userCode: UserCode, deviceName: DeviceName }),
  success: HttpApiSchema.NoContent,
  error: pairingErrors,
});

export const Device = HttpApiGroup.make("device")
  .add(preview, approve)
  .middleware(WebPairingRateLimit)
  .middleware(WebSessionAuth)
  .prefix("/device");
