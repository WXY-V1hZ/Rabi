import {
  CurrentUserId,
  PairingUnavailable,
  RabiApi,
  RateLimited,
  WebPairingRateLimit,
  WebSessionAuth,
} from "@rabi/contracts";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { Duration, Effect, Layer } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { RateLimiter } from "effect/persistence";
import { ServerConfig } from "../config.ts";
import { Db } from "../db/index.ts";
import { devicePairings } from "../db/schema.ts";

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

// 接入 Web 会话校验前，拒绝所有需要会话的请求。
export const WebSessionAuthPlaceholder = Layer.succeed(WebSessionAuth, () =>
  Effect.fail(new HttpApiError.Unauthorized()),
);

export const DeviceHandlers = HttpApiBuilder.group(RabiApi, "device", (handlers) =>
  handlers.handleAll({
    preview: Effect.fnUntraced(function* ({ payload }) {
      const db = yield* Db;
      const [pairing] = yield* db
        .select({ deviceName: devicePairings.requestedDeviceName })
        .from(devicePairings)
        .where(
          and(
            eq(devicePairings.userCode, payload.userCode),
            isNull(devicePairings.approvedAt),
            gt(devicePairings.expiresAt, sql`now()`),
          ),
        )
        .pipe(Effect.orDie);

      if (pairing === undefined) return yield* new PairingUnavailable({});
      return pairing;
    }),
    approve: () => Effect.succeed(HttpServerResponse.empty({ status: 501 })),
  }),
);
