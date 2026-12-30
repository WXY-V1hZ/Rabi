import { Console, Effect } from "effect";
import type { CliError } from "effect/cli";
import { toCliError } from "./errors.ts";
import { Daemon, serviceHelp } from "./services/Daemon.ts";

export const stop = Effect.fn("executor.stop")(
  function* () {
    const daemon = yield* Daemon;
    yield* daemon.stop;
    yield* Console.log("daemon 已停止");
  },
  Effect.catchTags({
    DaemonNotInstalled: toCliError("本地服务不存在，无需停止"),
    DaemonOperationFailed: toCliError("停止本地服务失败，" + serviceHelp),
  }),
) satisfies () => Effect.Effect<void, CliError.UserError, unknown>;
