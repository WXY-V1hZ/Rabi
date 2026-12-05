import { ExecutorApi } from "@rabi/contracts";
import { Context, Effect, Layer } from "effect";
import { HttpApiClient } from "effect/http-api";
import { ExecutorConfig } from "./config.ts";
import { FetchHttpClient } from "effect/http";

export class ApiClient extends Context.Service<ApiClient>()("rabi/executor/ApiClient", {
  make: Effect.gen(function* () {
    const { serverUrl } = yield* ExecutorConfig;
    return yield* HttpApiClient.make(ExecutorApi, { baseUrl: serverUrl });
  }),
}) {
  static readonly layer = Layer.effect(this, this.make).pipe(
    Layer.provide(Layer.mergeAll(FetchHttpClient.layer, ExecutorConfig.layer)),
  );
}
