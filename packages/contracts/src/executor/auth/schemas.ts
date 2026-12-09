import { Schema } from "effect";
import {
  DeviceAccessToken,
  DeviceCode,
  DeviceId,
  DeviceName,
  Seconds,
  UserCode,
} from "../../shared/schemas.ts";

export const PairRequest = Schema.Struct({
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
