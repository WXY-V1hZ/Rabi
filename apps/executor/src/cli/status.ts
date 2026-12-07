import { Console, Effect, Option } from "effect";
import { CredentialStore } from "./services/CredentialStore.ts";
import { Daemon } from "./services/Daemon.ts";

export const status = Effect.fn("executor.status")(function* () {
  const daemon = yield* Daemon;
  const credentialStore = yield* CredentialStore;
  const { activeState, loadState } = yield* daemon.status;
  const credential = yield* credentialStore.load;

  yield* Console.log(`设备凭据：${Option.isSome(credential) ? "已保存" : "未保存"}`);
  yield* Console.log(`本地服务：${activeState} (${loadState})`);
});
