import {
  DeviceAccessToken,
  DeviceAuth,
  ExecutorApi,
  MissingDeviceAccessToken,
  type TokenRequest,
} from "@rabi/contracts";
import { Context, Effect, Layer } from "effect";
import { FetchHttpClient, HttpClient, HttpClientError } from "effect/http";
import { HttpApiClient, HttpApiMiddleware } from "effect/http-api";
import { ExecutorConfig } from "./config.ts";

const requestTimeout = Effect.timeout("10 seconds");

const decodeTokenResponse = HttpApiClient.decodeResponse(ExecutorApi, {
  group: "executorAuth",
  endpoint: "token",
});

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
    const auth = yield* HttpApiClient.group(ExecutorApi, {
      group: "executorAuth",
      httpClient: yield* HttpClient.HttpClient,
      baseUrl: serverUrl,
    }).pipe(Effect.provide(DeviceAuthClient));
    return {
      auth: {
        pair: (input: Pick<Parameters<typeof auth.pair>[0], "payload">) =>
          auth.pair(input).pipe(requestTimeout),
        token: Effect.fnUntraced(function* ({
          payload,
        }: {
          readonly payload: typeof TokenRequest.Type;
        }) {
          const response = yield* auth.token({ payload, responseMode: "response-only" });
          if (response.status === 200) {
            // 契约解码复用已读取的响应体。
            yield* response.arrayBuffer.pipe(
              Effect.mapError(
                (cause) =>
                  new HttpClientError.HttpClientError({
                    reason: new HttpClientError.TransportError({
                      request: response.request,
                      cause,
                    }),
                  }),
              ),
            );
          }
          return yield* decodeTokenResponse(response);
        }, requestTimeout),
        check: (accessToken: typeof DeviceAccessToken.Type) =>
          auth
            .check()
            .pipe(Effect.provideService(CurrentDeviceAccessToken, accessToken), requestTimeout),
      },
    };
  }),
}) {
  static readonly layer = Layer.effect(this, this.make).pipe(
    Layer.provide(Layer.mergeAll(FetchHttpClient.layer, ExecutorConfig.layer)),
  );
}
