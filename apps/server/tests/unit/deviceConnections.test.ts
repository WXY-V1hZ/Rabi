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
        yield* connections.register(other, close("other"), () => Effect.void);
        yield* connections
          .register(device, close("first"), () => Effect.void)
          .pipe(Scope.provide(first));
        expect(yield* connections.isOnline(device)).toBe(true);
        yield* connections
          .register(device, close("second"), () => Effect.void)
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

it("并发浏览按请求标识匹配乱序响应，忽略无效消息并回收超时请求", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const connections = yield* DeviceConnections.make;
      const id = DeviceId.make(randomUUID());
      const ids: string[] = [];
      const receive = yield* connections.register(
        id,
        () => Effect.void,
        (request) =>
          Effect.sync(() => {
            ids.push(request.requestId);
          }),
      );
      const first = yield* Effect.forkChild(connections.browse(id, null));
      const second = yield* Effect.forkChild(connections.browse(id, "/test"));
      yield* TestClock.adjust("1 second");
      expect(ids).toHaveLength(2);
      yield* receive("not json");
      const respond = (requestId: string, path: string) =>
        receive(
          JSON.stringify({
            type: "browseResult",
            requestId,
            result: { path, parent: null, directories: [] },
          }),
        );
      yield* respond(ids[1]!, "/test");
      yield* respond(ids[0]!, "/home");
      expect((yield* Fiber.join(first)).path).toBe("/home");
      expect((yield* Fiber.join(second)).path).toBe("/test");
      const timeout = yield* Effect.forkChild(Effect.flip(connections.browse(id, null)));
      yield* TestClock.adjust("11 seconds");
      expect((yield* Fiber.join(timeout)).reason).toBe("timeout");
      yield* respond(ids[2]!, "/late");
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
          () => Deferred.succeed(first, undefined).pipe(Effect.asVoid),
        );
        const replaced = yield* Effect.forkChild(Effect.flip(connections.browse(id, null)));
        yield* Deferred.await(first);
        yield* connections.register(
          id,
          () => Effect.void,
          () => Deferred.succeed(second, undefined).pipe(Effect.asVoid),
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
