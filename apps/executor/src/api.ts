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

const CurrentDeviceAccessToken = Context.Reference<typeof DeviceAccessToken.Type | undefined>(
  "rabi/executor/CurrentDeviceAccessToken",
  {
    defaultValue: () => undefined,
  },
);

const DeviceAuthClient = HttpApiMiddleware.layerClientSecurity(
  DeviceAuth,
  "bearer",
  Effect.filterOrElse(
    CurrentDeviceAccessToken,
    (token): token is typeof DeviceAccessToken.Type => token !== undefined,
    () => Effect.die(new MissingDeviceAccessToken()),
  ),
);

export class ApiClient extends Context.Service<ApiClient>()("rabi/executor/ApiClient", {
  make: Effect.gen(function* () {
    const { serverUrl } = yield* ExecutorConfig;
    const client = yield* HttpApiClient.make(ExecutorApi, { baseUrl: serverUrl }).pipe(
      Effect.provide(DeviceAuthClient),
    );
    return {
      ...client,
      auth: {
        ...client.auth,
        check: (accessToken: typeof DeviceAccessToken.Type) =>
          client.auth.check().pipe(Effect.provideService(CurrentDeviceAccessToken, accessToken)),
      },
    };
  }),
}) {
  static readonly layer = Layer.effect(this, this.make).pipe(
    Layer.provide(Layer.mergeAll(FetchHttpClient.layer, ExecutorConfig.layer)),
  );
}
