import {
  CurrentDeviceId,
  CurrentUserId,
  DeviceAccessToken,
  DeviceAuth,
  InvalidDeviceCredential,
  WebSessionAuth,
} from "@rabi/contracts";
import { eq } from "drizzle-orm";
import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { HttpEffect, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiError } from "effect/http-api";
import { ServerConfig } from "./config.ts";
import { Db } from "./db/index.ts";
import { devices } from "./db/schema.ts";
import { sessionCookieName } from "./http/webAuthCookies.ts";
import { WebAuthService } from "./services/WebAuth.ts";
import { decodeSecret, secretDigest } from "./utils.ts";

// FIXME: 查询数据库不应在中间件做
export const DeviceAuthLayer = Layer.effect(
  DeviceAuth,
  Effect.gen(function* () {
    const db = yield* Db;
    return {
      bearer: (httpEffect, { credential }) =>
        Effect.gen(function* () {
          const token = Redacted.value(credential);
          if (!Schema.is(DeviceAccessToken.from)(token)) {
            return yield* new InvalidDeviceCredential({});
          }
          const [device] = yield* db
            .select({ id: devices.id })
            .from(devices)
            .where(eq(devices.accessTokenDigest, secretDigest(decodeSecret(token))))
            .pipe(Effect.orDie);
          if (device === undefined) return yield* new InvalidDeviceCredential({});
          return yield* Effect.provideService(httpEffect, CurrentDeviceId, device.id);
        }),
    };
  }),
).pipe(Layer.provide(Db.layer));

export const WebSessionAuthLayer = Layer.effect(
  WebSessionAuth,
  Effect.gen(function* () {
    const webAuth = yield* WebAuthService;
    const {
      webAuth: { secureCookies },
    } = yield* ServerConfig;
    const cookieName = sessionCookieName(secureCookies);

    return (next) =>
      Effect.gen(function* () {
        yield* HttpEffect.appendPreResponseHandler((_request, response) =>
          Effect.succeed(HttpServerResponse.setHeader(response, "cache-control", "no-store")),
        );
        const request = yield* HttpServerRequest.HttpServerRequest;
        const session = yield* webAuth.validateSession(request.cookies[cookieName]);
        if (Option.isNone(session)) return yield* new HttpApiError.Unauthorized();
        return yield* next.pipe(Effect.provideService(CurrentUserId, session.value.userId));
      });
  }),
).pipe(Layer.provide(WebAuthService.layer));
