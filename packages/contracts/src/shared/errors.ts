import { Schema } from "effect";
import { HttpApiSchema } from "effect/http-api";
import { Seconds } from "./schemas.ts";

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

export const TooManyRequests = RateLimited.pipe(
  HttpApiSchema.encodeToWithHeaders(
    { body: HttpApiSchema.Empty(429), headers: { "retry-after": Seconds } },
    {
      decode: ({ headers }) => new RateLimited({ retryAfterSeconds: headers["retry-after"] }),
      encode: ({ retryAfterSeconds }) => ({
        body: undefined,
        headers: { "retry-after": retryAfterSeconds },
      }),
    },
  ),
);
