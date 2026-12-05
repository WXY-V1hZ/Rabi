import { Config, Context, Effect, Layer } from "effect";
import * as NodeServices from "@effect/platform-node/NodeServices";
import os from "node:os";

export class ExecutorConfig extends Context.Service<ExecutorConfig>()("rabi/executor/Config", {
  make: Config.all({
    serverUrl: Config.URL("RABI_SERVER_URL").pipe(
      Config.withDefault(new URL("http://localhost:3000")),
    ),
    hostname: Config.succeed(os.hostname()),
  }).pipe(
    Effect.map((config) => ({
      ...config,
      authUrl: new URL(
        "device/auth",
        config.serverUrl.href.endsWith("/")
          ? config.serverUrl
          : new URL(`${config.serverUrl.href}/`),
      ),
    })),
  ),
}) {
  static readonly layer = Layer.effect(this, this.make).pipe(Layer.provide(NodeServices.layer));
}
