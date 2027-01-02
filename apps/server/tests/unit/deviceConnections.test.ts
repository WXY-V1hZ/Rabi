import { TestClock } from "effect/testing";
import { DeviceId } from "@rabi/contracts";
import { Deferred, Effect, Exit, Fiber, Scope } from "effect";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { DeviceConnections } from "../../src/services/DeviceConnections.ts";

it("旧连接迟到的清理不影响当前连接，其他设备独立上下线", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connections = yield* DeviceConnections.make;
        const device = DeviceId.make(randomUUID());
        const other = DeviceId.make(randomUUID());
        const first = yield* Scope.make();
        const second = yield* Scope.make();
        const closed: string[] = [];
        const close = (name: string) => () =>
          Effect.sync(() => {
            closed.push(name);
          });

        expect(yield* connections.isOnline(device)).toBe(false);
        yield* connections.register(other, close("other"), () => Effect.never);
        yield* connections
          .register(device, close("first"), () => Effect.never)
          .pipe(Scope.provide(first));
        expect(yield* connections.isOnline(device)).toBe(true);
        yield* connections
          .register(device, close("second"), () => Effect.never)
          .pipe(Scope.provide(second));
        expect(closed).toEqual(["first"]);

        yield* Scope.close(first, Exit.void);
        expect(yield* connections.isOnline(device)).toBe(true);
        yield* Scope.close(second, Exit.void);
        expect(yield* connections.isOnline(device)).toBe(false);
        expect(yield* connections.isOnline(other)).toBe(true);
      }),
    ),
  );
});

it("超时后释放并发名额，超出上限时直接返回繁忙", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const connections = yield* DeviceConnections.make;
      const id = DeviceId.make(randomUUID());
      yield* connections.register(
        id,
        () => Effect.void,
        (path) =>
          path === null ? Effect.never : Effect.succeed({ path, parent: null, directories: [] }),
      );
      const pending = yield* Effect.forkChild(
        Effect.all(
          Array.from({ length: 16 }, () => Effect.flip(connections.browse(id, null))),
          { concurrency: "unbounded" },
        ),
      );
      yield* TestClock.adjust("1 second");
      expect((yield* Effect.flip(connections.browse(id, "/test"))).reason).toBe("busy");
      yield* TestClock.adjust("10 seconds");
      expect((yield* Fiber.join(pending)).every((error) => error.reason === "timeout")).toBe(true);
      expect((yield* connections.browse(id, "/test")).path).toBe("/test");
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

it("替换和撤销连接都立即结束该连接的在途浏览", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connections = yield* DeviceConnections.make;
        const id = DeviceId.make(randomUUID());
        const first = yield* Deferred.make<void>();
        const second = yield* Deferred.make<void>();
        yield* connections.register(
          id,
          () => Effect.void,
          () => Deferred.succeed(first, undefined).pipe(Effect.andThen(Effect.never)),
        );
        const replaced = yield* Effect.forkChild(Effect.flip(connections.browse(id, null)));
        yield* Deferred.await(first);
        yield* connections.register(
          id,
          () => Effect.void,
          () => Deferred.succeed(second, undefined).pipe(Effect.andThen(Effect.never)),
        );
        expect((yield* Fiber.join(replaced)).reason).toBe("offline");
        const revoked = yield* Effect.forkChild(Effect.flip(connections.browse(id, null)));
        yield* Deferred.await(second);
        yield* connections.revoke(id);
        expect((yield* Fiber.join(revoked)).reason).toBe("offline");
      }),
    ),
  );
});
