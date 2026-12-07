import { Console, Effect, Option } from "effect";
import type { CliError } from "effect/cli";
import { toCliError } from "./errors.ts";
import { CredentialStore } from "./services/CredentialStore.ts";
import { Daemon } from "./services/Daemon.ts";

export const status = Effect.fn("executor.status")(
  function* () {
    const daemon = yield* Daemon;
    const credentialStore = yield* CredentialStore;
    const { activeState, loadState } = yield* daemon.status;
    const credential = yield* credentialStore.load;

    yield* Console.log(`设备凭据：${Option.isSome(credential) ? "已保存" : "未保存"}`);
    yield* Console.log(`本地服务：${activeState} (${loadState})`);
  },
  Effect.catchTags({
    DaemonNotInstalled: toCliError("本地服务不存在，请先安装 daemon 服务"),
    DaemonOperationFailed: toCliError(
      "查询本地服务状态失败，请运行 systemctl --user status rabi-daemon.service 查看详情",
    ),
    CredentialStoreError: (error) =>
      toCliError(`读取设备凭据失败，请检查 ${error.path} 的格式和读取权限`)(error),
  }),
) satisfies () => Effect.Effect<void, CliError.UserError, unknown>;
