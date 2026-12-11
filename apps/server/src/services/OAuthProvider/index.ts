import { Context, Effect, Layer, Option } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { ServerConfig } from "../../config.ts";
import { makeGitHubOAuthProvider } from "./github.ts";
import { OAuthLoginError } from "./provider.ts";
import type { OAuthProvider } from "./provider.ts";

export class OAuthProviderService extends Context.Service<OAuthProviderService>()(
  "rabi/server/OAuthProviderService",
  {
    make: Effect.gen(function* () {
      const {
        webAuth: { github },
      } = yield* ServerConfig;
      const http = yield* HttpClient.HttpClient;
      const providers = new Map<string, OAuthProvider>();

      if (Option.isSome(github)) {
        const strategy = makeGitHubOAuthProvider(github.value, http);
        providers.set(strategy.provider, strategy);
      }

      return {
        resolve: (provider: string): Effect.Effect<OAuthProvider, OAuthLoginError> => {
          const strategy = providers.get(provider);
          return strategy === undefined
            ? Effect.fail(new OAuthLoginError({ reason: "unavailable" }))
            : Effect.succeed(strategy);
        },
      };
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make).pipe(Layer.provide(FetchHttpClient.layer));
}
