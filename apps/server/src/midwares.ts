import { CurrentUserId, RateLimited, WebPairingRateLimit, WebSessionAuth } from "@rabi/contracts";
import { and, eq, gt, sql } from "drizzle-orm";
import { Duration, Effect, Layer } from "effect";
import { HttpEffect, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiError } from "effect/http-api";
import { RateLimiter } from "effect/persistence";
import { ServerConfig, WebAuthConfig } from "./config.ts";
import { Db } from "./db/index.ts";
import { webSessions } from "./db/schema.ts";
import {
  readWebSessionToken,
  sessionExpiry,
  setWebSessionCookie,
  webTokenDigest,
} from "./handlers/webAuth.ts";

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
    const db = yield* Db;
    const { secureCookies } = yield* WebAuthConfig;

    return (next) =>
      Effect.gen(function* () {
        yield* HttpEffect.appendPreResponseHandler((_request, response) =>
          Effect.succeed(HttpServerResponse.setHeader(response, "cache-control", "no-store")),
        );
        const request = yield* HttpServerRequest.HttpServerRequest;
        const token = readWebSessionToken(request.cookies, secureCookies);
        if (token === undefined) return yield* new HttpApiError.Unauthorized();

        // Check expiry after taking the row lock, even when another request was renewing it.
        const lockedSession = db.$with("locked_web_session").as(
          db
            .select({ tokenDigest: webSessions.tokenDigest, expiresAt: webSessions.expiresAt })
            .from(webSessions)
            .where(eq(webSessions.tokenDigest, webTokenDigest(token)))
            .for("update"),
        );
        const [session] = yield* db
          .with(lockedSession)
          .update(webSessions)
          .set({ expiresAt: sql`greatest(${webSessions.expiresAt}, ${sessionExpiry})` })
          .from(lockedSession)
          .where(
            and(
              eq(webSessions.tokenDigest, lockedSession.tokenDigest),
              gt(lockedSession.expiresAt, sql`clock_timestamp()`),
            ),
          )
          .returning({ userId: webSessions.userId })
          .pipe(Effect.orDie);

        if (session === undefined) return yield* new HttpApiError.Unauthorized();
        yield* HttpEffect.appendPreResponseHandler((_request, response) =>
          setWebSessionCookie(response, token, secureCookies),
        );
        return yield* next.pipe(Effect.provideService(CurrentUserId, session.userId));
      });
  }),
);
