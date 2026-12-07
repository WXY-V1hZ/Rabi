import { Schema } from "effect";
import { DeviceAccessToken, DeviceCode, DeviceId, Seconds, UserId } from "../../shared/schemas.ts";

export const PairRequest = Schema.Struct({
  deviceName: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
});

export const PairResponse = Schema.Struct({
  userCode: Schema.String.check(Schema.isPattern(/^[A-Z0-9]{8}$/)),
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
    userId: UserId,
  }),
]).pipe(Schema.brand("TokenResponse"));

export const CheckResponse = Schema.Struct({
  deviceId: DeviceId,
  userId: UserId,
});
