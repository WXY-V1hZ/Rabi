import { createHash, randomBytes, randomUUID } from "node:crypto";
import { CurrentUserId, RabiApi, UserId, WebAuth, WebLoginError } from "@rabi/contracts";
import { and, eq, gt, sql } from "drizzle-orm";
import { Data, Duration, Effect, Option, Redacted, Schema } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
  HttpServerResponse,
} from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import * as oauth from "oauth4webapi";
import { WebAuthConfig } from "../config.ts";
import { Db } from "../db/index.ts";
import { oauthIdentities, oauthLoginAttempts, users, webSessions } from "../db/schema.ts";

const provider = "github";
const githubServer = {
  issuer: "https://github.com",
  authorization_endpoint: "https://github.com/login/oauth/authorize",
  token_endpoint: "https://github.com/login/oauth/access_token",
} satisfies oauth.AuthorizationServer;
const callbackPath = WebAuth.endpoints.githubCallback.path;
const redirectHeaders = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
const loginAttemptSeconds = 10 * 60;
const sessionSeconds = 7 * 24 * 60 * 60;

export const sessionExpiry = sql`clock_timestamp() + make_interval(secs => ${sessionSeconds})`;

const newWebToken = () => randomBytes(32).toString("base64url");
const webTokenPattern = /^[A-Za-z0-9_-]{43}$/;
export const webTokenDigest = (token: string) => createHash("sha256").update(token).digest();

const webCookieOptions = (secure: boolean, path: string) =>
  ({ httpOnly: true, secure, sameSite: "lax", path }) as const;

const sessionCookieName = (secure: boolean) => (secure ? "__Host-rabi-session" : "rabi-session");

export function readWebSessionToken(cookies: Readonly<Record<string, string>>, secure: boolean) {
  const token = cookies[sessionCookieName(secure)];
  return token !== undefined && webTokenPattern.test(token) ? token : undefined;
}

export const setWebSessionCookie = (
  response: HttpServerResponse.HttpServerResponse,
  token: string,
  secure: boolean,
) =>
  HttpServerResponse.setCookie(response, sessionCookieName(secure), token, {
    ...webCookieOptions(secure, "/"),
    maxAge: Duration.seconds(sessionSeconds),
  }).pipe(Effect.orDie);

const clearWebSessionCookie = (response: HttpServerResponse.HttpServerResponse, secure: boolean) =>
  HttpServerResponse.expireCookie(
    response,
    sessionCookieName(secure),
    webCookieOptions(secure, "/"),
  ).pipe(Effect.orDie);

const GitHubProfile = Schema.Struct({
  id: Schema.Int.check(Schema.isGreaterThan(0)),
  login: Schema.NonEmptyString,
});

type LoginError = typeof WebLoginError.Type;

class GitHubLoginError extends Data.TaggedError("GitHubLoginError")<{ reason: LoginError }> {}

function loginCookieName(state: string, secure: boolean) {
  return `${secure ? "__Secure-" : ""}rabi-login-${state}`;
}

function redirectToWeb(userCode: string | null, error?: LoginError) {
  const query = new URLSearchParams();
  if (userCode !== null) query.set("userCode", userCode);
  if (error !== undefined) query.set("loginError", error);
  const path = userCode === null ? "/" : "/device/auth";
  const location = query.size === 0 ? path : `${path}?${query.toString()}`;
  return HttpServerResponse.redirect(location, { headers: redirectHeaders });
}

const signIn = Effect.fnUntraced(function* (profile: typeof GitHubProfile.Type, token: string) {
  const db = yield* Db;
  const providerUserId = String(profile.id);

  yield* db
    .transaction(
      (tx) =>
        Effect.gen(function* () {
          // Serialize first sign-in for this GitHub identity before creating its Rabi account.
          yield* tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${`github:${providerUserId}`}, 0))`,
          );
          const [identity] = yield* tx
            .update(oauthIdentities)
            .set({ providerUsername: profile.login })
            .where(
              and(
                eq(oauthIdentities.provider, provider),
                eq(oauthIdentities.providerUserId, providerUserId),
              ),
            )
            .returning({ userId: oauthIdentities.userId });

          const userId = identity?.userId ?? UserId.make(randomUUID());
          if (identity === undefined) {
            yield* tx.insert(users).values({ id: userId });
            yield* tx.insert(oauthIdentities).values({
              provider,
              providerUserId,
              userId,
              providerUsername: profile.login,
            });
          }

          yield* tx
            .insert(webSessions)
            .values({ tokenDigest: webTokenDigest(token), userId, expiresAt: sessionExpiry });
        }),
      { isolationLevel: "read committed" },
    )
    .pipe(Effect.orDie);
});

const githubProfile = Effect.fnUntraced(function* (
  client: oauth.Client,
  clientSecret: Redacted.Redacted<string>,
  redirectUri: string,
  parameters: URLSearchParams,
  state: string,
  codeVerifier: string,
) {
  const callback = yield* Effect.try({
    try: () => oauth.validateAuthResponse(githubServer, client, parameters, state),
    catch: (error) =>
      new GitHubLoginError({
        reason:
          error instanceof oauth.AuthorizationResponseError
            ? error.error === "access_denied"
              ? "cancelled"
              : "unavailable"
            : "invalid_attempt",
      }),
  });

  return yield* Effect.gen(function* () {
    const token = yield* Effect.tryPromise(async (signal) => {
      const response = await oauth.authorizationCodeGrantRequest(
        githubServer,
        client,
        oauth.ClientSecretPost(Redacted.value(clientSecret)),
        callback,
        redirectUri,
        codeVerifier,
        { signal },
      );
      return oauth.processAuthorizationCodeResponse(githubServer, client, response);
    });

    const http = yield* HttpClient.HttpClient;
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
    Effect.mapError(() => new GitHubLoginError({ reason: "unavailable" })),
  );
});

export const WebAuthHandlers = HttpApiBuilder.group(RabiApi, "webAuth", (handlers) =>
  handlers.handleAll({
    githubLogin: Effect.fnUntraced(function* ({ query }) {
      const { github, origin, secureCookies } = yield* WebAuthConfig;
      if (Option.isNone(github)) return yield* new HttpApiError.ServiceUnavailable();

      const state = oauth.generateRandomState();
      const codeVerifier = oauth.generateRandomCodeVerifier();
      const codeChallenge = yield* Effect.promise(() =>
        oauth.calculatePKCECodeChallenge(codeVerifier),
      );
      const browserNonce = newWebToken();

      const db = yield* Db;
      yield* db
        .insert(oauthLoginAttempts)
        .values({
          state,
          browserNonceDigest: webTokenDigest(browserNonce),
          codeVerifier,
          pairingUserCode: query.userCode ?? null,
          expiresAt: sql`clock_timestamp() + make_interval(secs => ${loginAttemptSeconds})`,
        })
        .pipe(Effect.orDie);

      const authorize = new URL(githubServer.authorization_endpoint);
      authorize.search = new URLSearchParams({
        client_id: github.value.clientId,
        redirect_uri: new URL(callbackPath, origin).href,
        response_type: "code",
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      }).toString();

      return yield* HttpServerResponse.setCookie(
        HttpServerResponse.redirect(authorize, { headers: redirectHeaders }),
        loginCookieName(state, secureCookies),
        browserNonce,
        {
          ...webCookieOptions(secureCookies, callbackPath),
          maxAge: Duration.seconds(loginAttemptSeconds),
        },
      ).pipe(Effect.orDie);
    }),

    githubCallback: Effect.fnUntraced(function* ({ query, request }) {
      const { github, origin, secureCookies } = yield* WebAuthConfig;
      const [state] = query.state ?? [];
      if (query.state?.length !== 1 || state === undefined || !webTokenPattern.test(state)) {
        return redirectToWeb(null, "invalid_attempt");
      }

      const cookieName = loginCookieName(state, secureCookies);
      const browserNonce = request.cookies[cookieName];
      if (browserNonce === undefined || !webTokenPattern.test(browserNonce)) {
        return redirectToWeb(null, "invalid_attempt");
      }

      const db = yield* Db;
      const [attempt] = yield* db
        .delete(oauthLoginAttempts)
        .where(
          and(
            eq(oauthLoginAttempts.state, state),
            eq(oauthLoginAttempts.browserNonceDigest, webTokenDigest(browserNonce)),
            gt(oauthLoginAttempts.expiresAt, sql`clock_timestamp()`),
          ),
        )
        .returning({
          codeVerifier: oauthLoginAttempts.codeVerifier,
          userCode: oauthLoginAttempts.pairingUserCode,
        })
        .pipe(Effect.orDie);

      if (attempt === undefined) return redirectToWeb(null, "invalid_attempt");

      const response = yield* Effect.gen(function* () {
        const { code = [], error = [] } = query;
        const [authorizationCode] = code;
        const [authorizationError] = error;
        if (!(
          (code.length === 1 && authorizationCode && error.length === 0) ||
          (error.length === 1 && authorizationError && code.length === 0)
        )) {
          return yield* new GitHubLoginError({ reason: "invalid_attempt" });
        }
        if (Option.isNone(github)) return yield* new GitHubLoginError({ reason: "unavailable" });

        const profile = yield* githubProfile(
          { client_id: github.value.clientId },
          github.value.clientSecret,
          new URL(callbackPath, origin).href,
          new URL(request.url, origin).searchParams,
          state,
          attempt.codeVerifier,
        );
        const token = newWebToken();
        yield* signIn(profile, token);
        return yield* setWebSessionCookie(redirectToWeb(attempt.userCode), token, secureCookies);
      }).pipe(
        Effect.catchTag("GitHubLoginError", ({ reason }) =>
          Effect.succeed(redirectToWeb(attempt.userCode, reason)),
        ),
      );

      return yield* HttpServerResponse.expireCookie(
        response,
        cookieName,
        webCookieOptions(secureCookies, callbackPath),
      ).pipe(Effect.orDie);
    }),

    session: Effect.fnUntraced(function* () {
      const db = yield* Db;
      const userId = yield* CurrentUserId;
      const [identity] = yield* db
        .select({ providerUsername: oauthIdentities.providerUsername })
        .from(oauthIdentities)
        .where(and(eq(oauthIdentities.provider, provider), eq(oauthIdentities.userId, userId)))
        .limit(1)
        .pipe(Effect.orDie);

      if (identity === undefined)
        return yield* Effect.die(new Error("Web session has no GitHub identity"));
      return { provider, providerUsername: identity.providerUsername };
    }),

    logout: Effect.fnUntraced(function* ({ request }) {
      const { origin, secureCookies } = yield* WebAuthConfig;
      const requestOrigin = request.headers.origin;
      if (requestOrigin !== undefined && requestOrigin !== origin.origin) {
        return yield* new HttpApiError.Forbidden();
      }

      const token = readWebSessionToken(request.cookies, secureCookies);
      if (token !== undefined) {
        const db = yield* Db;
        yield* db
          .delete(webSessions)
          .where(eq(webSessions.tokenDigest, webTokenDigest(token)))
          .pipe(Effect.orDie);
      }

      return yield* clearWebSessionCookie(
        HttpServerResponse.empty({ headers: { "cache-control": "no-store" } }),
        secureCookies,
      );
    }),
  }),
);
