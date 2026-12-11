import { Effect, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import type { HttpClient } from "effect/http";
import * as oauth from "oauth4webapi";
import { OAuthLoginError } from "./provider.ts";
import type { OAuthProvider } from "./provider.ts";

const provider = "github";
const server = {
  issuer: "https://github.com",
  authorization_endpoint: "https://github.com/login/oauth/authorize",
  token_endpoint: "https://github.com/login/oauth/access_token",
} satisfies oauth.AuthorizationServer;

const GitHubProfile = Schema.Struct({
  id: Schema.Int.check(Schema.isGreaterThan(0)),
  login: Schema.NonEmptyString,
});

export function makeGitHubOAuthProvider(
  { clientId, clientSecret }: { clientId: string; clientSecret: Redacted.Redacted },
  http: HttpClient.HttpClient,
): OAuthProvider {
  const client = { client_id: clientId } satisfies oauth.Client;

  return {
    provider,
    beginLogin: Effect.fnUntraced(function* ({ state, redirectUri }) {
      const codeVerifier = oauth.generateRandomCodeVerifier();
      const codeChallenge = yield* Effect.promise(() =>
        oauth.calculatePKCECodeChallenge(codeVerifier),
      );
      const authorizationUrl = new URL(server.authorization_endpoint);
      authorizationUrl.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      }).toString();
      return { authorizationUrl, codeVerifier };
    }),
    completeLogin: Effect.fnUntraced(function* ({ state, redirectUri, parameters, codeVerifier }) {
      const codes = parameters.getAll("code");
      const errors = parameters.getAll("error");
      if (!(
        (codes.length === 1 && codes[0] && errors.length === 0) ||
        (errors.length === 1 && errors[0] && codes.length === 0)
      )) {
        return yield* new OAuthLoginError({ reason: "invalid_attempt" });
      }

      const callback = yield* Effect.try({
        try: () => oauth.validateAuthResponse(server, client, parameters, state),
        catch: (error) =>
          new OAuthLoginError({
            reason:
              error instanceof oauth.AuthorizationResponseError
                ? error.error === "access_denied"
                  ? "cancelled"
                  : "unavailable"
                : "invalid_attempt",
          }),
      });

      const profile = yield* Effect.gen(function* () {
        const token = yield* Effect.tryPromise(async (signal) => {
          const response = await oauth.authorizationCodeGrantRequest(
            server,
            client,
            oauth.ClientSecretPost(Redacted.value(clientSecret)),
            callback,
            redirectUri,
            codeVerifier,
            { signal },
          );
          return oauth.processAuthorizationCodeResponse(server, client, response);
        });

        const request = HttpClientRequest.get("https://api.github.com/user", {
          headers: {
            accept: "application/vnd.github+json",
            "user-agent": "Rabi",
            "x-github-api-version": "2026-03-10",
          },
        }).pipe(HttpClientRequest.bearerToken(token.access_token));

        return yield* http
          .execute(request)
          .pipe(
            Effect.flatMap(HttpClientResponse.filterStatusOk),
            Effect.flatMap(HttpClientResponse.schemaBodyJson(GitHubProfile)),
            Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
          );
      }).pipe(
        Effect.timeout("10 seconds"),
        Effect.mapError(() => new OAuthLoginError({ reason: "unavailable" })),
      );

      return {
        provider,
        providerUserId: String(profile.id),
        providerUsername: profile.login,
      };
    }),
  };
}
