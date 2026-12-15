import { HttpApiError, HttpApiMiddleware, HttpApiSchema, HttpApiSecurity } from "effect/http-api";
import { Context, Data, Schema } from "effect";
import { TooManyRequests } from "./errors.ts";
import { DeviceId, type UserId } from "./schemas.ts";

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

export class CurrentDeviceId extends Context.Service<CurrentDeviceId, typeof DeviceId.Type>()(
  "CurrentDeviceId",
) {}

export class DeviceAuth extends HttpApiMiddleware.Service<
  DeviceAuth,
  { provides: CurrentDeviceId }
>()("DeviceAuth", {
  requiredForClient: true,
  security: { bearer: HttpApiSecurity.bearer },
  error: InvalidDeviceCredentialResponse,
}) {}

export class CurrentUserId extends Context.Service<CurrentUserId, typeof UserId.Type>()(
  "CurrentUserId",
) {}

export class WebSessionAuth extends HttpApiMiddleware.Service<
  WebSessionAuth,
  { provides: CurrentUserId }
>()("WebSessionAuth", {
  error: HttpApiError.UnauthorizedNoContent,
}) {}

export class WebPairingRateLimit extends HttpApiMiddleware.Service<
  WebPairingRateLimit,
  { requires: CurrentUserId }
>()("WebPairingRateLimit", { error: TooManyRequests }) {}
