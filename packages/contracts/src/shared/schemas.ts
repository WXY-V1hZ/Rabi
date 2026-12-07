import { Schema } from "effect";

export const Seconds = Schema.Int.check(Schema.isGreaterThan(0));

const RandomSecretHex = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
export const DeviceId = Schema.String.check(Schema.isUUID(4)).pipe(Schema.brand("DeviceId"));
export const DeviceCode = Schema.RedactedFromValue(
  RandomSecretHex.pipe(Schema.brand("DeviceCode")),
);
export const DeviceAccessToken = Schema.RedactedFromValue(
  RandomSecretHex.pipe(Schema.brand("DeviceAccessToken")),
);

export const UserId = Schema.String.check(Schema.isUUID(4)).pipe(Schema.brand("UserId"));
