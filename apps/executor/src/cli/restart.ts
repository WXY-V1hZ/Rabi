import { Console, Effect } from "effect";
import type { CliError } from "effect/cli";
import { toCliError } from "./errors.ts";
import { Daemon, serviceHelp } from "./services/Daemon.ts";

export const restart = Effect.fn("executor.restart")(
  function* () {
    const daemon = yield* Daemon;
    yield* daemon.restart;
    yield* Console.log("daemon 重启完成");
  },
  Effect.catchTags({
    DaemonNotInstalled: toCliError("本地服务不存在，请先安装 daemon 服务"),
    DaemonOperationFailed: toCliError("重启本地服务失败，" + serviceHelp),
  }),
) satisfies () => Effect.Effect<void, CliError.UserError, unknown>;
