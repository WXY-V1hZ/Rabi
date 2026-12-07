import { Config, Context, Effect, Layer, Path } from "effect";
import * as NodeServices from "@effect/platform-node/NodeServices";
import os from "node:os";

export class ExecutorConfig extends Context.Service<ExecutorConfig>()("rabi/executor/Config", {
  make: Effect.gen(function* () {
    const path = yield* Path.Path;

    return yield* Config.all({
      // 固定配置
      hostname: Config.succeed(os.hostname()),
      authRelativeUrl: Config.succeed("device/auth"),
      credentialFilePath: Config.succeed(path.join(os.homedir(), ".rabi", "credential.json")),
      // 可变配置
      serverUrl: Config.URL("RABI_SERVER_URL").pipe(
        Config.withDefault(new URL("http://localhost:3000")),
      ),
    });
  }),
}) {
  static readonly layer = Layer.effect(this, this.make).pipe(Layer.provide(NodeServices.layer));
}
