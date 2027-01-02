import { Config, Context, Effect, Layer, Path, Schema } from "effect";
import * as NodeServices from "@effect/platform-node/NodeServices";
import os from "node:os";
import { executorConnectionPath } from "@rabi/contracts";

const serverAddress = Config.schema(
  Schema.URL.check(
    Schema.makeFilter(
      (url) =>
        ((url.protocol === "http:" || url.protocol === "https:") &&
          !url.username &&
          !url.password &&
          !url.href.includes("?") &&
          !url.href.includes("#")) ||
        "请使用不含凭据、查询参数和片段的 HTTP 或 HTTPS 服务地址",
    ),
  ),
  "RABI_SERVER_URL",
).pipe(Config.withDefault(new URL("http://localhost:3000")));

export function serverAddresses(serverUrl: URL) {
  const base = new URL(serverUrl);
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  const connectionUrl = new URL(executorConnectionPath.slice(1), base);
  connectionUrl.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  return { serverUrl, connectionUrl, deviceAuthUrl: new URL("device/auth", base) };
}

export class ExecutorConfig extends Context.Service<ExecutorConfig>()("rabi/executor/Config", {
  make: Effect.gen(function* () {
    const path = yield* Path.Path;

    return {
      hostname: os.hostname(),
      credentialFilePath: path.join(os.homedir(), ".rabi", "credential.json"),
      ...serverAddresses(yield* serverAddress),
    };
  }),
}) {
  static readonly layer = Layer.effect(this, this.make).pipe(Layer.provide(NodeServices.layer));
}
