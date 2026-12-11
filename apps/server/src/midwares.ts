import {
  CurrentUserId,
  CurrentWebSessionIdentity,
  RateLimited,
  WebPairingRateLimit,
  WebSessionAuth,
} from "@rabi/contracts";
import { Duration, Effect, Layer, Option } from "effect";
import { HttpEffect, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiError } from "effect/http-api";
import { RateLimiter } from "effect/persistence";
import { ServerConfig } from "./config.ts";
import { sessionCookieName, setWebSessionCookie } from "./http/webAuthCookies.ts";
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
);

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
        const token = request.cookies[cookieName];
        if (token === undefined) return yield* new HttpApiError.Unauthorized();

        const session = yield* webAuth.getSession(token);
        if (Option.isNone(session)) return yield* new HttpApiError.Unauthorized();
        yield* HttpEffect.appendPreResponseHandler((_request, response) =>
          setWebSessionCookie(response, token, secureCookies),
        );
        const { userId, provider, providerUsername } = session.value;
        return yield* next.pipe(
          Effect.provideService(CurrentUserId, userId),
          Effect.provideService(CurrentWebSessionIdentity, { provider, providerUsername }),
        );
      });
  }),
);
