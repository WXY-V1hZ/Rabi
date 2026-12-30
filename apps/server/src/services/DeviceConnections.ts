import type { DeviceId } from "@rabi/contracts";
import { Context, Effect, Layer } from "effect";

type Close = (reason: "replaced" | "revoked") => Effect.Effect<void>;
type Connection = { readonly close: Close };

export class DeviceConnections extends Context.Service<DeviceConnections>()(
  "rabi/server/DeviceConnections",
  {
    make: Effect.sync(() => {
      const current = new Map<typeof DeviceId.Type, Connection>();

      const register = (deviceId: typeof DeviceId.Type, close: Close) => {
        const connection = { close };
        return Effect.acquireRelease(
          Effect.gen(function* () {
            const previous = current.get(deviceId);
            current.set(deviceId, connection);
            if (previous) yield* previous.close("replaced");
          }),
          () =>
            Effect.sync(() => {
              if (current.get(deviceId) === connection) current.delete(deviceId);
            }),
        );
      };

      const isOnline = (deviceId: typeof DeviceId.Type) => Effect.sync(() => current.has(deviceId));
      const revoke = Effect.fnUntraced(function* (deviceId: typeof DeviceId.Type) {
        const connection = current.get(deviceId);
        current.delete(deviceId);
        if (connection) yield* connection.close("revoked");
      });
      return { register, isOnline, revoke };
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
