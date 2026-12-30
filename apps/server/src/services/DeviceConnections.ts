import type { DeviceId } from "@rabi/contracts";
import { Context, Effect, Layer } from "effect";

type Connection = { readonly close: Effect.Effect<void> };

export class DeviceConnections extends Context.Service<DeviceConnections>()(
  "rabi/server/DeviceConnections",
  {
    make: Effect.sync(() => {
      const current = new Map<typeof DeviceId.Type, Connection>();

      const register = (deviceId: typeof DeviceId.Type, close: Effect.Effect<void>) => {
        const connection = { close };
        return Effect.acquireRelease(
          Effect.gen(function* () {
            const previous = current.get(deviceId);
            current.set(deviceId, connection);
            if (previous) yield* previous.close;
          }),
          () =>
            Effect.sync(() => {
              if (current.get(deviceId) === connection) current.delete(deviceId);
            }),
        );
      };

      const isOnline = (deviceId: typeof DeviceId.Type) => Effect.sync(() => current.has(deviceId));
      return { register, isOnline };
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
