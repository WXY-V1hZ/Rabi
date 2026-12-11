import {
  CurrentUserId,
  CurrentWebSessionIdentity,
  RabiApi,
  UserId,
  WebSessionAuth,
} from "@rabi/contracts";
import { ConfigProvider, Duration, Effect, Layer, Ref } from "effect";
import { HttpServer } from "effect/http";
import { HttpApi, HttpApiBuilder, HttpApiTest } from "effect/http-api";
import { RateLimiter } from "effect/persistence";
import { TestClock } from "effect/testing";
import { expect, it } from "vitest";
import { ServerConfig } from "../../src/config.ts";
import { WebPairingRateLimitLayer } from "../../src/midwares.ts";

const config = ServerConfig.layer.pipe(
  Layer.provide(
    ConfigProvider.layer(
      ConfigProvider.fromEnv({
        env: { RABI_PAIRING_RATE_LIMIT: "1", RABI_PAIRING_RATE_WINDOW_SECONDS: "2" },
      }),
    ),
  ),
);
const rateLimit = WebPairingRateLimitLayer.pipe(
  Layer.provide([config, RateLimiter.layer.pipe(Layer.provide(RateLimiter.layerStoreMemory))]),
);

const firstUser = UserId.make("7c19424f-07c7-4cca-9469-107daf8d69b2");
const secondUser = UserId.make("e08b69fb-bc39-4915-ad3e-ad5fe99cd177");
const testApi = HttpApi.make("WebPairingRateLimitTest").add(RabiApi.groups.device);
const userCode = "UNIT1234";
const deviceName = "test-device";

const makePairingClient = Effect.gen(function* () {
  const currentUser = yield* Ref.make(firstUser);
  const approvalCount = yield* Ref.make(0);
  const webSession = Layer.succeed(WebSessionAuth, (next) =>
    next.pipe(
      Effect.provideServiceEffect(CurrentUserId, Ref.get(currentUser)),
      Effect.provideService(CurrentWebSessionIdentity, {
        provider: "github",
        providerUsername: "octocat",
      }),
    ),
  );
  const device = HttpApiBuilder.group(testApi, "device", (handlers) =>
    handlers
      .handle("preview", () => Effect.succeed({ deviceName }))
      .handle("approve", () => Ref.update(approvalCount, (count) => count + 1)),
  ).pipe(Layer.provideMerge(Layer.mergeAll(webSession, rateLimit)));

  const { device: client } = yield* HttpApiTest.groups(testApi, ["device"]).pipe(
    Effect.provide([device, HttpServer.layerServices]),
  );
  return { client, currentUser, approvalCount };
});

it("同一账号的预览和批准共享限额，另一账号仍可访问", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { client, currentUser, approvalCount } = yield* makePairingClient;
      expect(yield* client.preview({ payload: { userCode } })).toEqual({ deviceName });

      const approve = client.approve({ payload: { userCode, deviceName } });
      expect(yield* Effect.result(approve)).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "RateLimited", retryAfterSeconds: 2 },
      });
      expect(yield* Ref.get(approvalCount)).toBe(0);

      yield* Ref.set(currentUser, secondUser);
      yield* approve;
      expect(yield* Ref.get(approvalCount)).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

it("将剩余等待时间向上取整，到期后恢复配对额度", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { client } = yield* makePairingClient;
      const preview = client.preview({ payload: { userCode } });
      yield* preview;

      yield* TestClock.adjust(Duration.millis(1_500));
      expect(yield* Effect.result(preview)).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "RateLimited", retryAfterSeconds: 1 },
      });

      yield* TestClock.adjust(Duration.millis(500));
      expect(yield* preview).toEqual({ deviceName });
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});
