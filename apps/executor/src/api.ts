import {
  DeviceAccessToken,
  DeviceAuth,
  ExecutorApi,
  MissingDeviceAccessToken,
} from "@rabi/contracts";
import { Context, Effect, Layer } from "effect";
import { HttpApiClient, HttpApiMiddleware } from "effect/http-api";
import { ExecutorConfig } from "./config.ts";
import { FetchHttpClient } from "effect/http";

export const CurrentDeviceAccessToken = Context.Reference<
  typeof DeviceAccessToken.Type | undefined
>("rabi/executor/CurrentDeviceAccessToken", {
  defaultValue: () => undefined,
});

const DeviceAuthClient = HttpApiMiddleware.layerClientSecurity(
  DeviceAuth,
  "bearer",
  Effect.filterOrFail(
    CurrentDeviceAccessToken,
    (token) => !(token === undefined),
    () => new MissingDeviceAccessToken(),
  ),
);

export class ApiClient extends Context.Service<ApiClient>()("rabi/executor/ApiClient", {
  make: Effect.gen(function* () {
    const { serverUrl } = yield* ExecutorConfig;
    return yield* HttpApiClient.make(ExecutorApi, { baseUrl: serverUrl }).pipe(
      Effect.provide(DeviceAuthClient),
    );
  }),
}) {
  static readonly layer = Layer.effect(this, this.make).pipe(
    Layer.provide(Layer.mergeAll(FetchHttpClient.layer, ExecutorConfig.layer)),
  );
}
