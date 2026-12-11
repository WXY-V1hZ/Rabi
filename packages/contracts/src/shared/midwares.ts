import { HttpApiError, HttpApiMiddleware, HttpApiSchema, HttpApiSecurity } from "effect/http-api";
import { Context, Data, Schema } from "effect";
import { TooManyRequests } from "./errors.ts";
import type { UserId, WebSessionIdentity } from "./schemas.ts";

const invalidTokenChallenge = 'Bearer error="invalid_token"';

export class InvalidDeviceCredential extends Schema.TaggedError<
  InvalidDeviceCredential,
  { readonly brand: unique symbol }
>()("InvalidDeviceCredential", {}, { httpApiStatus: 401 }) {}

const InvalidDeviceCredentialResponse = InvalidDeviceCredential.pipe(
  HttpApiSchema.encodeToWithHeaders(
    {
      body: InvalidDeviceCredential,
      headers: {
        "www-authenticate": Schema.Literal(invalidTokenChallenge),
      },
    },
    {
      decode: ({ body }) => body,
      encode: (body) =>
        ({
          body,
          headers: { "www-authenticate": invalidTokenChallenge },
        }) as const,
    },
  ),
);

export class MissingDeviceAccessToken extends Data.TaggedError("MissingDeviceAccessToken") {}

export class DeviceAuth extends HttpApiMiddleware.Service<DeviceAuth>()("DeviceAuth", {
  requiredForClient: true,
  security: { bearer: HttpApiSecurity.bearer },
  error: InvalidDeviceCredentialResponse,
}) {}

export class CurrentUserId extends Context.Service<CurrentUserId, typeof UserId.Type>()(
  "CurrentUserId",
) {}

export class CurrentWebSessionIdentity extends Context.Service<
  CurrentWebSessionIdentity,
  typeof WebSessionIdentity.Type
>()("CurrentWebSessionIdentity") {}

export class WebSessionAuth extends HttpApiMiddleware.Service<
  WebSessionAuth,
  { provides: CurrentUserId | CurrentWebSessionIdentity }
>()("WebSessionAuth", {
  error: HttpApiError.UnauthorizedNoContent,
}) {}

export class WebPairingRateLimit extends HttpApiMiddleware.Service<
  WebPairingRateLimit,
  { requires: CurrentUserId }
>()("WebPairingRateLimit", { error: TooManyRequests }) {}
