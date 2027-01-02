import { assert, it } from "@effect/vitest";
import { InvalidDeviceCredential } from "@rabi/contracts";
import { Clock, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { ConnectionFailed, reconnectPolicy } from "../../src/daemon/reconnect.ts";

it.effect("连续握手失败退避到 30 秒，连接成功后重置，明确拒绝后停止", () =>
  Effect.gen(function* () {
    const times: number[] = [];
    const attempt = Effect.gen(function* () {
      times.push(yield* Clock.currentTimeMillis);
      if (times.length === 10) return yield* new InvalidDeviceCredential({});
      return yield* new ConnectionFailed({ connected: times.length === 8 });
    });
    const failure = yield* Effect.forkChild(
      attempt.pipe(Effect.retry(reconnectPolicy), Effect.flip),
    );
    yield* TestClock.adjust("100 seconds");
    assert.instanceOf(yield* Fiber.join(failure), InvalidDeviceCredential);
    assert.deepEqual(
      times.slice(1).map((time, i) => (time - times[i]!) / 1000),
      [1, 2, 4, 8, 16, 30, 30, 1, 2],
    );
  }),
);
