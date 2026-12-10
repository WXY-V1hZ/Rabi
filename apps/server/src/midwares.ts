import { CurrentUserId, RateLimited, WebPairingRateLimit, WebSessionAuth } from "@rabi/contracts";
import { Duration, Effect, Layer } from "effect";
import { HttpApiError } from "effect/http-api";
import { RateLimiter } from "effect/persistence";
import { ServerConfig } from "./config.ts";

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
