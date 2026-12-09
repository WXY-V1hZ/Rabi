import { HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import {
  CheckResponse,
  PairRequest,
  PairResponse,
  TokenRequest,
  TokenResponse,
} from "./schemas.ts";
import { PairingUnavailable, TooManyRequests } from "../../shared/errors.ts";
import { DeviceAuth } from "../../shared/midwares.ts";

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

export const ExecutorAuth = HttpApiGroup.make("executorAuth")
  .add(pair, token, check)
  .prefix("/auth");
