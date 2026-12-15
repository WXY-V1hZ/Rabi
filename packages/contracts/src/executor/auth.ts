import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import { PairingUnavailable, TooManyRequests } from "../shared/errors.ts";
import { DeviceAuth } from "../shared/midwares.ts";
import {
  DeviceAccessToken,
  DeviceCode,
  DeviceId,
  DeviceName,
  Seconds,
  UserCode,
} from "../shared/schemas.ts";

const PairRequest = Schema.Struct({
  deviceName: DeviceName,
});

export const PairResponse = Schema.Struct({
  userCode: UserCode,
  deviceCode: DeviceCode,
  expiresInSeconds: Seconds,
  pollIntervalSeconds: Seconds,
});

export const TokenRequest = Schema.Struct({
  deviceCode: DeviceCode,
});

export const TokenResponse = Schema.Union([
  Schema.Struct({ status: Schema.Literal("pending") }),
  Schema.Struct({
    status: Schema.Literal("ok"),
    deviceId: DeviceId,
    accessToken: DeviceAccessToken,
  }),
]);

export const CheckResponse = Schema.Struct({
  deviceId: DeviceId,
});

const pair = HttpApiEndpoint.post("pair", "/pair", {
  payload: PairRequest,
  success: PairResponse.pipe(HttpApiSchema.status(201)),
  error: [HttpApiError.BadRequestNoContent, TooManyRequests],
});

const token = HttpApiEndpoint.post("token", "/token", {
  payload: TokenRequest,
  success: TokenResponse,
  error: [HttpApiError.BadRequestNoContent, PairingUnavailable, TooManyRequests],
});

const check = HttpApiEndpoint.get("check", "/check", {
  success: CheckResponse,
  error: TooManyRequests,
}).middleware(DeviceAuth);

// TODO: ExecutorAuthRateLimiter
export const ExecutorAuth = HttpApiGroup.make("executorAuth")
  .add(pair, token, check)
  .prefix("/auth");
