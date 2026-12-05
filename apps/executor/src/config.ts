import { Config, Context, Layer } from "effect";
import * as NodeServices from "@effect/platform-node/NodeServices";
import os from "node:os";

export class ExecutorConfig extends Context.Service<ExecutorConfig>()("rabi/ExecutorConfig", {
  make: Config.all({
    serverUrl: Config.URL("RABI_SERVER_URL").pipe(
      Config.withDefault(new URL("http://localhost:3000")),
    ),
    hostname: Config.succeed(os.hostname()),
  }),
}) {
  static readonly layer = Layer.effect(this, this.make).pipe(Layer.provide(NodeServices.layer));
}
