import { Config, Context, Effect, Layer, Option, Path, Schema } from "effect";
import * as NodeServices from "@effect/platform-node/NodeServices";
import os from "node:os";

export class ExecutorConfig extends Context.Service<ExecutorConfig>()("rabi/executor/Config", {
  make: Effect.gen(function* () {
    const path = yield* Path.Path;
    const configDir = os.homedir();

    const CredentialRelativeFilePath = Schema.NonEmptyString.check(
      Schema.makeFilter((value) => {
        const resolved = path.resolveWithin(configDir, value);
        return Option.isSome(resolved) && path.relative(configDir, resolved.value) !== ""
          ? undefined
          : "必须是配置目录内的相对文件路径";
      }),
    );

    return yield* Config.all({
      // 固定配置
      hostname: Config.succeed(os.hostname()),
      authRelativeUrl: Config.succeed("device/auth"),
      rabiHomeDir: Config.succeed(path.join(configDir, ".rabi")),
      // 可变配置
      serverUrl: Config.URL("RABI_SERVER_URL").pipe(
        Config.withDefault(new URL("http://localhost:3000")),
      ),
      credentialRelativeFilePath: Config.schema(
        CredentialRelativeFilePath,
        "RABI_CREDENTIAL_RELATIVE_FILE_PATH",
      ).pipe(Config.withDefault("credential.json")),
    });
  }),
}) {
  static readonly layer = Layer.effect(this, this.make).pipe(Layer.provide(NodeServices.layer));
}
