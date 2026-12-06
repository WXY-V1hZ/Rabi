import { Schema } from "effect";
import { Seconds } from "../../shared/schemas.ts";

export class PairingUnavailable extends Schema.TaggedError<
  PairingUnavailable,
  { readonly brand: unique symbol }
>()("PairingUnavailable", {}, { httpApiStatus: 404 }) {}

export class RateLimited extends Schema.TaggedError<
  RateLimited,
  { readonly brand: unique symbol }
>()("RateLimited", {
  retryAfterSeconds: Seconds,
}) {}
