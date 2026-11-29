import { Context, Effect, Layer } from "effect";
import { HttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { RabiApi } from "protocol";
import { ServerUrl } from "../config.ts";

const makeRabiHttpClient = Effect.gen(function* () {
  const serverUrl = yield* ServerUrl;
  const httpClient = yield* HttpClient.HttpClient;
  const api = yield* HttpApiClient.makeWith(RabiApi, {
    httpClient,
    baseUrl: serverUrl,
  });

  return {
    /** 按共享 HTTP 契约调用 Rabi Server。 */
    api,
    /** 与请求目标一致的 Server 地址，供保存连接凭据时使用。 */
    serverUrl,
  };
});

/** 为 Executor 提供配置完成的 Rabi HTTP 客户端。 */
export class RabiHttpClient extends Context.Service<RabiHttpClient>()(
  "executor/services/RabiHttpClient",
  { make: makeRabiHttpClient },
) {
  /** 读取 Server 地址，使用调用方提供的 HTTP 传输装配客户端。 */
  static readonly layer = Layer.effect(RabiHttpClient, RabiHttpClient.make);
}
