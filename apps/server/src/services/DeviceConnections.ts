import { BrowseResponse, DirectoryError, type DeviceId, type BrowseRequest } from "@rabi/contracts";
import { Deferred, Context, Effect, Layer, Schema, Option } from "effect";
import { randomUUID } from "node:crypto";

type Close = (reason: "replaced" | "revoked") => Effect.Effect<void>;
type Send = (request: typeof BrowseRequest.Type) => Effect.Effect<void, DirectoryError>;
type Result = typeof BrowseResponse.Type.result;
const offline = Effect.fail(new DirectoryError({ reason: "offline" }));
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(BrowseResponse));

function makeConnection(close: Close, send: Send) {
  const pending = new Map<string, Deferred.Deferred<Result, DirectoryError>>();
  const disconnect = Effect.sync(() => {
    for (const reply of pending.values()) Deferred.doneUnsafe(reply, offline);
    pending.clear();
  });
  const receive = (message: string | Uint8Array) =>
    Effect.sync(() => {
      const response = decode(
        typeof message === "string" ? message : new TextDecoder().decode(message),
      );
      if (Option.isNone(response)) return;
      const { requestId, result } = response.value;
      const reply = pending.get(requestId);
      if (reply) Deferred.doneUnsafe(reply, Effect.succeed(result));
    });
  const browse = Effect.fnUntraced(function* (path: string | null) {
    if (pending.size >= 16) return yield* new DirectoryError({ reason: "busy" });
    const requestId = randomUUID();
    const reply = Deferred.makeUnsafe<Result, DirectoryError>();
    pending.set(requestId, reply);
    const result = yield* send({ type: "browse", requestId, path }).pipe(
      Effect.andThen(Deferred.await(reply)),
      Effect.timeoutOrElse({
        duration: "10 seconds",
        orElse: () => Effect.fail(new DirectoryError({ reason: "timeout" })),
      }),
      Effect.ensuring(
        Effect.sync(() => {
          pending.delete(requestId);
        }),
      ),
    );
    if (typeof result === "string") return yield* new DirectoryError({ reason: result });
    return result;
  });
  return {
    receive,
    browse,
    disconnect,
    close: (reason: Parameters<Close>[0]) => disconnect.pipe(Effect.andThen(close(reason))),
  };
}

export class DeviceConnections extends Context.Service<DeviceConnections>()(
  "rabi/server/DeviceConnections",
  {
    make: Effect.sync(() => {
      const current = new Map<typeof DeviceId.Type, ReturnType<typeof makeConnection>>();
      const register = (deviceId: typeof DeviceId.Type, close: Close, send: Send) => {
        const connection = makeConnection(close, send);
        return Effect.acquireRelease(
          Effect.gen(function* () {
            const previous = current.get(deviceId);
            current.set(deviceId, connection);
            if (previous) yield* previous.close("replaced");
            return connection.receive;
          }),
          () =>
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
