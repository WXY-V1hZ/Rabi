import { Context, Effect, Layer, Schema, Stream } from "effect";
import { ChildProcess } from "effect/process";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";

const DaemonOperation = Schema.Literals(["restart", "stop", "status"]);

export class DaemonError extends Schema.TaggedError<
  DaemonError,
  { readonly brand: unique symbol }
>()("DaemonError", {
  operation: DaemonOperation,
  message: Schema.String,
}) {}

export interface DaemonStatus {
  readonly loadState: string;
  readonly activeState: string;
}

type DaemonAction = Exclude<DaemonError["operation"], "status">;
const unit = "rabi-daemon.service";

export class Daemon extends Context.Service<Daemon>()("rabi/executor/Daemon", {
  make: Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner;
    const runAction = (operation: DaemonAction) =>
      spawner
        .exitCode(
          ChildProcess.make("systemctl", ["--user", operation, unit], {
            stderr: "inherit",
          }),
        )
        .pipe(
          Effect.mapError(
            (error) =>
              new DaemonError({
                operation,
                message: `无法执行 systemctl ${operation}：${error.message}`,
              }),
          ),
          Effect.filterOrFail(
            (code) => code === 0,
            (code) => new DaemonError({ operation, message: `systemctl 退出码：${code}` }),
          ),
          Effect.asVoid,
        );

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
        Effect.mapError(
          (error) =>
            new DaemonError({
              operation: "status",
              message: `无法查询 systemctl：${error.message}`,
            }),
        ),
      );
      if (code !== 0) {
        return yield* new DaemonError({
          operation: "status",
          message: `systemctl 退出码：${code}`,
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
      const activeState = props.get("ActiveState");
      if (loadState === undefined || activeState === undefined) {
        return yield* new DaemonError({
          operation: "status",
          message: "systemctl 输出缺少 LoadState 或 ActiveState",
        });
      }
      return { loadState, activeState };
    }).pipe(Effect.scoped);

    return {
      restart: runAction("restart"),
      stop: runAction("stop"),
      status,
    };
  }),
}) {
  static readonly layer = Layer.effect(this, this.make);
}
