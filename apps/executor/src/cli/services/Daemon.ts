import { Context, Effect, Layer, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";

export class DaemonStartError extends Schema.TaggedError<
  DaemonStartError,
  { readonly brand: unique symbol }
>()("DaemonStartError", {
  message: Schema.String,
}) {}

export class Daemon extends Context.Service<Daemon>()("rabi/executor/Daemon", {
  make: Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner;
    const start = Effect.gen(function* () {
      const command = ChildProcess.make("systemctl", ["--user", "start", "rabi-daemon.service"], {
        stderr: "inherit",
      });
      const code = yield* spawner
        .exitCode(command)
        .pipe(
          Effect.catchTag(
            "PlatformError",
            (error) => new DaemonStartError({ message: `无法执行 systemctl：${error.message}` }),
          ),
        );
      if (code != 0) return yield* new DaemonStartError({ message: `systemctl 退出码：${code}` });
    });
    return { start };
  }),
}) {
  static readonly layer = Layer.effect(this, this.make);
}
