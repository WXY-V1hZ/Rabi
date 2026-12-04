import {
  Context,
  Deferred,
  Duration,
  Effect,
  Layer,
  Option,
  Schema,
} from "effect";
import { Socket } from "effect/socket";
import { ExecutorHeartbeat, executorConnectionReplaced } from "protocol";

const decodeHeartbeat = Schema.decodeUnknownOption(ExecutorHeartbeat);
const encodeHeartbeat = Schema.encodeSync(ExecutorHeartbeat);

const monitorConnection = Effect.fnUntraced(function* (
  reader: Socket.Reader,
  writer: Socket.Writer,
  pingInterval: Duration.Input,
  pongTimeout: Duration.Input,
) {
  let pending: { sequence: number; pong: Deferred.Deferred<void> } | undefined;

  const receive = Effect.gen(function* () {
    const frames = yield* reader.pull;
    for (const frame of frames) {
      const message = decodeHeartbeat(frame);
      if (Option.isNone(message) || message.value.type !== "pong") continue;
      const awaiting = pending;
      if (awaiting?.sequence === message.value.sequence) {
        yield* Deferred.succeed(awaiting.pong, undefined);
      }
    }
  }).pipe(Effect.forever);

  const send = Effect.gen(function* () {
    let sequence = 0;
    while (true) {
      const pong = yield* Deferred.make<void>();
      pending = { sequence, pong };
      yield* writer.write(encodeHeartbeat({ type: "ping", sequence }));
      const reply = yield* Deferred.await(pong).pipe(
        Effect.timeoutOption(pongTimeout),
      );
      if (Option.isNone(reply)) return;
      sequence += 1;
      yield* Effect.sleep(pingInterval);
    }
  });

  yield* Effect.raceFirst(receive, send);
});

const makeExecutorConnections = (options: {
  readonly pingInterval?: Duration.Input;
  readonly pongTimeout?: Duration.Input;
}) =>
  Effect.sync(() => {
    const current = new Map<string, Deferred.Deferred<void>>();

    return {
      /** 查询该实例当前是否有仍有效的已认证连接。 */
      isOnline: (executorId: string) =>
        Effect.sync(() => current.has(executorId)),

      /** 接管同一实例的旧连接，在心跳失联、关闭或取消时移除本连接。 */
      serve: Effect.fnUntraced(function* (
        executorId: string,
        socket: Socket.Socket,
      ) {
        const reader = yield* socket.reader;
        const writer = yield* socket.writer;
        const replaced = yield* Effect.acquireRelease(
          Effect.sync(() => {
            const signal = Deferred.makeUnsafe<void>();
            const old = current.get(executorId);
            current.set(executorId, signal);
            if (old !== undefined) Deferred.doneUnsafe(old, Effect.void);
            return signal;
          }),
          (signal) =>
            Effect.sync(() => {
              if (current.get(executorId) === signal)
                current.delete(executorId);
            }),
        );

        const code = yield* Effect.raceFirst(
          Deferred.await(replaced).pipe(Effect.as(executorConnectionReplaced)),
          monitorConnection(
            reader,
            writer,
            options.pingInterval ?? "10 seconds",
            options.pongTimeout ?? "5 seconds",
          ).pipe(Effect.as(1001)),
        );
        yield* writer.write(new Socket.CloseEvent(code));
      }, Effect.scoped),
    };
  });

/** 管理应用内每个 Executor 的当前连接及其心跳。 */
export class ExecutorConnections extends Context.Service<ExecutorConnections>()(
  "server/services/ExecutorConnections",
  { make: makeExecutorConnections({}) },
) {
  /** 创建连接表，可覆盖心跳间隔与 Pong 等待期限。 */
  static layer(
    options: {
      readonly pingInterval?: Duration.Input;
      readonly pongTimeout?: Duration.Input;
    } = {},
  ) {
    return Layer.effect(this, makeExecutorConnections(options));
  }
}
