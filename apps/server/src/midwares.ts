import { CurrentUserId, RateLimited, WebPairingRateLimit, WebSessionAuth } from "@rabi/contracts";
import { Duration, Effect, Layer, Option } from "effect";
import { HttpEffect, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiError } from "effect/http-api";
import { RateLimiter } from "effect/persistence";
import { ServerConfig } from "./config.ts";
import { sessionCookieName } from "./http/webAuthCookies.ts";
import { WebAuthService } from "./services/WebAuth.ts";

export const WebPairingRateLimitLayer = Layer.effect(
  WebPairingRateLimit,
  Effect.gen(function* () {
    const limiter = yield* RateLimiter.RateLimiter;
    const { pairingRateLimit } = yield* ServerConfig;

    return (next) =>
      Effect.gen(function* () {
        const userId = yield* CurrentUserId;
        yield* limiter.consume({ ...pairingRateLimit, key: `device-pairing:${userId}` }).pipe(
          Effect.catchTag("RateLimiterError", ({ reason }) =>
            reason._tag === "RateLimitExceeded"
              ? Effect.fail(
                  new RateLimited({
                    retryAfterSeconds: Math.max(
                      1,
                      Math.ceil(Duration.toSeconds(reason.retryAfter)),
                    ),
                  }),
                )
              : Effect.die(reason),
          ),
        );
        return yield* next;
      });
  }),
).pipe(Layer.provide(RateLimiter.layer.pipe(Layer.provide(RateLimiter.layerStoreMemory))));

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
