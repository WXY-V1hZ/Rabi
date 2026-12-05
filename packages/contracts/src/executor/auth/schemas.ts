import { Schema } from "effect";
import { DeviceCode, Seconds } from "../../shared/schemas.ts";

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
    deviceId: Schema.NonEmptyString,
    accessToken: Schema.RedactedFromValue(Schema.NonEmptyString),
  }),
]);

export type PairRequest = typeof PairRequest.Type;
export type PairResponse = typeof PairResponse.Type;
export type TokenRequest = typeof TokenRequest.Type;
export type TokenResponse = typeof TokenResponse.Type;
