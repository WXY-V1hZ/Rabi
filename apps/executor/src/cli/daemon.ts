import { Console, Effect, Runtime } from "effect";
import { CliError, Command } from "effect/cli";
import { ExecutorIdentityPath } from "../config.ts";
import { maintainExecutorConnection } from "../services/ExecutorConnection.ts";
import { loadExecutorCredential } from "../storage/ExecutorCredential.ts";

class DaemonCredentialError extends CliError.UserError {
  readonly [Runtime.errorExitCode] = 2;
}

/** 启动前台 daemon 并保持 Server 连接，缺少凭据时正常退出。 */
export const daemon = Command.make("daemon", {}, () =>
  Effect.gen(function* () {
    const identityPath = yield* ExecutorIdentityPath;
    const credential = yield* loadExecutorCredential(identityPath).pipe(
      Effect.mapError((cause) => {
        const details = { cause, userMessage: cause.message };
        return cause._tag === "ExecutorCredentialReadFailed"
          ? new CliError.UserError(details)
          : new DaemonCredentialError(details);
      }),
    );
    if (credential === null) {
      return yield* Console.log(
        "未找到本地 Executor 连接凭据，请运行 rabi login",
      );
    }
    yield* maintainExecutorConnection(credential).pipe(
      Effect.mapError(
        (cause) =>
          new DaemonCredentialError({ cause, userMessage: cause.message }),
      ),
    );
  }),
).pipe(Command.withDescription("启动 Executor daemon"));
