import { HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import {
  CheckResponse,
  PairRequest,
  PairResponse,
  TokenRequest,
  TokenResponse,
} from "./schemas.ts";
import { PairingUnavailable, RateLimited } from "./errors.ts";
import { Seconds } from "../../shared/schemas.ts";
import { DeviceAuth } from "../../shared/midwares.ts";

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

export const Auth = HttpApiGroup.make("auth").add(pair, token, check).prefix("/auth");
