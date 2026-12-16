import { Schema } from "effect";

export const Seconds = Schema.Int.check(Schema.isGreaterThan(0));

export const UserCode = Schema.String.check(Schema.isPattern(/^[A-Z0-9]{8}$/));
export const DeviceName = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(100));

const RandomSecretHex = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
export const DeviceId = Schema.String.check(Schema.isUUID(4)).pipe(Schema.brand("DeviceId"));
export const DeviceCode = Schema.RedactedFromValue(
  RandomSecretHex.pipe(Schema.brand("DeviceCode")),
);
export const DeviceAccessToken = Schema.RedactedFromValue(
  RandomSecretHex.pipe(Schema.brand("DeviceAccessToken")),
);

export const UserId = Schema.String.check(Schema.isUUID(4)).pipe(Schema.brand("UserId"));

export const WebSessionIdentity = Schema.Struct({
  userId: UserId,
  provider: Schema.NonEmptyString,
  providerUsername: Schema.NonEmptyString,
});
