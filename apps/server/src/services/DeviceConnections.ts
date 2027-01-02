import { DirectoryError, type DeviceId, type Directory } from "@rabi/contracts";
import { Context, Deferred, Effect, Layer, Semaphore } from "effect";

type Close = (reason: "replaced" | "revoked") => Effect.Effect<void>;
type Browse = (path: string | null) => Effect.Effect<typeof Directory.Type, DirectoryError>;
const offline = Effect.fail(new DirectoryError({ reason: "offline" }));

const makeConnection = Effect.fnUntraced(function* (close: Close, call: Browse) {
  const closed = yield* Deferred.make<void>();
  const disconnect = Deferred.succeed(closed, undefined);
  const permits = yield* Semaphore.make(16);
  const browse = (path: string | null) =>
    call(path).pipe(
      Effect.raceFirst(Deferred.await(closed).pipe(Effect.andThen(offline))),
      Effect.timeoutOrElse({
        duration: "10 seconds",
        orElse: () => Effect.fail(new DirectoryError({ reason: "timeout" })),
      }),
      permits.withPermitsIfAvailable(1),
      Effect.flatMap(Effect.fromOption(() => new DirectoryError({ reason: "busy" }))),
    );
  return {
    browse,
    disconnect,
    close: (reason: Parameters<Close>[0]) => disconnect.pipe(Effect.andThen(close(reason))),
  };
});

export class DeviceConnections extends Context.Service<DeviceConnections>()(
  "rabi/server/DeviceConnections",
  {
    make: Effect.sync(() => {
      const current = new Map<
        typeof DeviceId.Type,
        Effect.Success<ReturnType<typeof makeConnection>>
      >();
      const register = (deviceId: typeof DeviceId.Type, close: Close, call: Browse) => {
        return Effect.acquireRelease(
          Effect.gen(function* () {
            const connection = yield* makeConnection(close, call);
            const previous = current.get(deviceId);
            current.set(deviceId, connection);
            if (previous) yield* previous.close("replaced");
            return connection;
          }),
          (connection) =>
            Effect.gen(function* () {
              if (current.get(deviceId) === connection) current.delete(deviceId);
              yield* connection.disconnect;
            }),
        );
      };
      const browse = (deviceId: typeof DeviceId.Type, path: string | null) =>
        Effect.suspend(() => current.get(deviceId)?.browse(path) ?? offline);
      const isOnline = (deviceId: typeof DeviceId.Type) => Effect.sync(() => current.has(deviceId));
      const revoke = Effect.fnUntraced(function* (deviceId: typeof DeviceId.Type) {
        const connection = current.get(deviceId);
        current.delete(deviceId);
        if (connection) yield* connection.close("revoked");
      });
      return { register, isOnline, revoke, browse };
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
