import { Context, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { RabiApi } from "@rabi/contracts";

export const urls = HttpApiClient.urlBuilder(RabiApi);

export class ApiClient extends Context.Service<ApiClient>()("rabi/web/ApiClient", {
  make: HttpApiClient.make(RabiApi),
}) {
  static readonly layer = Layer.effect(this, this.make).pipe(Layer.provide(FetchHttpClient.layer));
}
