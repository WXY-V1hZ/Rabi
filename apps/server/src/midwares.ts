import {
  CurrentDeviceId,
  CurrentUserId,
  DeviceAuth,
  RabiApi,
  WebSessionAuth,
} from "@rabi/contracts";
import { Effect, Layer, Option } from "effect";
import { HttpEffect, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiError } from "effect/http-api";
import { databaseResponse } from "./http/database.ts";
import { ServerConfig } from "./config.ts";
import { sessionCookieName, setWebSessionCookie } from "./http/webAuthCookies.ts";
import { DeviceAuthService } from "./services/DeviceAuth.ts";
import { WebAuthService } from "./services/WebAuth.ts";

export const DeviceAuthLayer = Layer.effect(
  DeviceAuth,
  Effect.gen(function* () {
    const deviceAuth = yield* DeviceAuthService;
    return {
      bearer: (httpEffect, { credential }) =>
        Effect.gen(function* () {
          const deviceId = yield* deviceAuth.authenticate(credential).pipe(databaseResponse);
          return yield* Effect.provideService(httpEffect, CurrentDeviceId, deviceId);
        }),
    };
  }),
).pipe(Layer.provide(DeviceAuthService.layer));

export const WebSessionAuthLayer = Layer.effect(
  WebSessionAuth,
  Effect.gen(function* () {
    const webAuth = yield* WebAuthService;
    const {
      webAuth: { secureCookies },
    } = yield* ServerConfig;
    const cookieName = sessionCookieName(secureCookies);

    return (next, { endpoint }) =>
      Effect.gen(function* () {
        yield* HttpEffect.appendPreResponseHandler((_request, response) =>
          Effect.succeed(HttpServerResponse.setHeader(response, "cache-control", "no-store")),
        );
        const request = yield* HttpServerRequest.HttpServerRequest;
        const token = request.cookies[cookieName];
        if (token === undefined) return yield* new HttpApiError.Unauthorized();
        const session = yield* webAuth
          .validateSession(token, {
            renew: endpoint === RabiApi.groups.webAuth.endpoints.account,
          })
          .pipe(databaseResponse);
        if (Option.isNone(session)) return yield* new HttpApiError.Unauthorized();
        const response = yield* next.pipe(
          Effect.provideService(CurrentUserId, session.value.userId),
        );
        return session.value.renewed
          ? yield* setWebSessionCookie(response, token, secureCookies)
          : response;
      });
  }),
).pipe(Layer.provide(WebAuthService.layer));
