import { Context, Data, Effect, Layer, Stream } from "effect";
import { ChildProcess } from "effect/process";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";

export class DaemonNotInstalled extends Data.TaggedError("DaemonNotInstalled")<{}> {
  override get message(): string {
    return "本地服务不存在";
  }
}

export class DaemonOperationFailed extends Data.TaggedError("DaemonOperationFailed")<{
  readonly operation: "restart" | "stop" | "status";
  readonly cause: unknown;
}> {
  override get message(): string {
    return "systemctl 执行失败";
  }
}

const unit = "rabi-daemon.service";

export class Daemon extends Context.Service<Daemon>()("rabi/executor/Daemon", {
  make: Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner;
    const status = Effect.gen(function* () {
      const command = ChildProcess.make(
        "systemctl",
        ["--user", "--no-pager", "show", "--property=LoadState", "--property=ActiveState", unit],
        { stderr: "inherit" },
      );
      const [code, output] = yield* spawner.spawn(command).pipe(
        Effect.flatMap((handle) =>
          Effect.all([handle.exitCode, handle.stdout.pipe(Stream.decodeText(), Stream.mkString)], {
            concurrency: "unbounded",
          }),
        ),
        Effect.mapError((cause) => new DaemonOperationFailed({ operation: "status", cause })),
      );
      if (code !== 0) {
        return yield* new DaemonOperationFailed({
          operation: "status",
          cause: new Error(`systemctl 退出码：${code}`),
        });
      }
      const props = new Map(
        output
          .split(/\r?\n/)
          .filter((line) => line.includes("="))
          .map((line) => {
            const idx = line.indexOf("=");
            return [line.slice(0, idx), line.slice(idx + 1)] as const;
          }),
      );
      const loadState = props.get("LoadState");
      if (loadState === "not-found") {
        return yield* new DaemonNotInstalled();
      }
      const activeState = props.get("ActiveState");
      if (!loadState || !activeState) {
        return yield* new DaemonOperationFailed({
          operation: "status",
          cause: new Error("systemctl 输出缺少 LoadState 或 ActiveState"),
        });
      }
      return { loadState, activeState };
    }).pipe(Effect.scoped);

    const runAction = (operation: "restart" | "stop") =>
      Effect.gen(function* () {
        yield* status;
        const code = yield* spawner
          .exitCode(
            ChildProcess.make("systemctl", ["--user", operation, unit], { stderr: "inherit" }),
          )
          .pipe(Effect.mapError((cause) => new DaemonOperationFailed({ operation, cause })));
        if (code !== 0) {
          return yield* new DaemonOperationFailed({
            operation,
            cause: new Error(`systemctl 退出码：${code}`),
          });
        }
      });

    return {
      restart: runAction("restart"),
      stop: runAction("stop"),
      status,
    };
  }),
}) {
  static readonly layer = Layer.effect(this, this.make);
}
