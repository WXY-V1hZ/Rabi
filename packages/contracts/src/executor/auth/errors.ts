import { Schema } from "effect";
import { Seconds } from "../../shared/schemas.ts";

export class PairingUnavailable extends Schema.TaggedError<PairingUnavailable>()(
  "PairingUnavailable",
  {},
  { httpApiStatus: 404 },
) {}

export class RateLimited extends Schema.TaggedError<RateLimited>()("RateLimited", {
  retryAfterSeconds: Seconds,
}) {}
