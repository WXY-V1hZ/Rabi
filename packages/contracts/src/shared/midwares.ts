import { HttpApiMiddleware, HttpApiSchema, HttpApiSecurity } from "effect/http-api";
import { Data, Schema } from "effect";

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

export class DeviceAuth extends HttpApiMiddleware.Service<
  DeviceAuth,
  { clientError: MissingDeviceAccessToken }
>()("DeviceAuth", {
  requiredForClient: true,
  security: { bearer: HttpApiSecurity.bearer },
  error: InvalidDeviceCredentialResponse,
}) {}
