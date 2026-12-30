import { DeviceId } from "@rabi/contracts";
import { Effect, Exit, Scope } from "effect";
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
        yield* connections.register(other, close("other"));
        yield* connections.register(device, close("first")).pipe(Scope.provide(first));
        expect(yield* connections.isOnline(device)).toBe(true);
        yield* connections.register(device, close("second")).pipe(Scope.provide(second));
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
