import { Schema } from "effect";

export const DeviceCode = Schema.RedactedFromValue(Schema.NonEmptyString);
export const Seconds = Schema.Int.check(Schema.isGreaterThan(0));
