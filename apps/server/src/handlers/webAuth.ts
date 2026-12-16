import type { WebLoginError } from "@rabi/contracts";
import { CurrentUserId, RabiApi, WebRedirect } from "@rabi/contracts";
import { Duration, Effect, Layer, Option, Schema } from "effect";
import { HttpEffect, HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { ServerConfig } from "../config.ts";
import {
  sessionCookieName,
  setWebSessionCookie,
  webCookieOptions,
} from "../http/webAuthCookies.ts";
import { WebSessionAuthLayer } from "../midwares.ts";
import { loginAttemptSeconds, WebAuthService } from "../services/WebAuth.ts";

const callbackPath = RabiApi.groups.webAuth.endpoints.githubCallback.path;
const redirectHeaders = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

function loginCookieName(state: string, secure: boolean) {
  return `${secure ? "__Secure-" : ""}rabi-login-${state}`;
}

const isWebRedirect = Schema.is(WebRedirect);

function redirectToWeb(redirect: string | null, error?: typeof WebLoginError.Type) {
  const target = isWebRedirect(redirect) ? redirect : null;
  if (error === undefined) {
    const { pathname, search, hash } = new URL(target ?? "/", "https://rabi.invalid");
    return HttpServerResponse.redirect(pathname + search + hash, { headers: redirectHeaders });
  }
  const query = new URLSearchParams({ loginError: error });
  if (target !== null) query.set("redirect", target);
  return HttpServerResponse.redirect(`/login?${query.toString()}`, { headers: redirectHeaders });
}

export const WebAuthHandlers = HttpApiBuilder.group(RabiApi, "webAuth", (handlers) =>
  Effect.gen(function* () {
    const {
      webAuth: { origin, secureCookies },
    } = yield* ServerConfig;
    const webAuth = yield* WebAuthService;
    const redirectUri = new URL(callbackPath, origin).href;
    const loginCookieOptions = webCookieOptions(secureCookies, callbackPath);
    const cookieName = sessionCookieName(secureCookies);

    return handlers.handleAll({
      githubLogin: Effect.fnUntraced(function* ({ query }) {
        const { authorizationUrl, state, browserNonce } = yield* webAuth
          .beginLogin({ redirectUri, redirect: query.redirect })
          .pipe(
            Effect.catchTag("OAuthLoginError", () =>
              Effect.fail(new HttpApiError.ServiceUnavailable()),
            ),
          );

        return yield* HttpServerResponse.setCookie(
          HttpServerResponse.redirect(authorizationUrl, { headers: redirectHeaders }),
          loginCookieName(state, secureCookies),
          browserNonce,
          { ...loginCookieOptions, maxAge: Duration.seconds(loginAttemptSeconds) },
        ).pipe(Effect.orDie);
      }),

      githubCallback: Effect.fnUntraced(function* ({ query, request }) {
        const [state] = query.state ?? [];
        if (query.state?.length !== 1 || state === undefined) {
          return redirectToWeb(null, "invalid_attempt");
        }

        const cookieName = loginCookieName(state, secureCookies);
        const expireLoginCookie = (response: HttpServerResponse.HttpServerResponse) =>
          HttpServerResponse.expireCookie(response, cookieName, loginCookieOptions).pipe(
            Effect.orDie,
          );

        return yield* webAuth
          .completeLogin({
            redirectUri,
            state,
            browserNonce: request.cookies[cookieName],
            parameters: new URL(request.url, origin).searchParams,
          })
          .pipe(
            Effect.flatMap(({ token, redirect }) =>
              setWebSessionCookie(redirectToWeb(redirect), token, secureCookies).pipe(
                Effect.flatMap(expireLoginCookie),
              ),
            ),
            Effect.catchTags({
              InvalidLoginAttempt: () => Effect.succeed(redirectToWeb(null, "invalid_attempt")),
              WebLoginFailed: ({ reason, redirect }) =>
                expireLoginCookie(redirectToWeb(redirect, reason)),
            }),
          );
      }),

      account: () => Effect.flatMap(CurrentUserId, webAuth.getAccount),

      renew: Effect.fnUntraced(function* ({ request }) {
        yield* HttpEffect.appendPreResponseHandler((_request, response) =>
          Effect.succeed(HttpServerResponse.setHeader(response, "cache-control", "no-store")),
        );
        const token = request.cookies[cookieName];
        if (token === undefined) return yield* new HttpApiError.Unauthorized();

        const session = yield* webAuth.renewSession(token);
        if (Option.isNone(session)) return yield* new HttpApiError.Unauthorized();
        return yield* setWebSessionCookie(HttpServerResponse.empty(), token, secureCookies);
      }),

      logout: Effect.fnUntraced(function* ({ request }) {
        const requestOrigin = request.headers.origin;
        if (requestOrigin !== undefined && requestOrigin !== origin.origin) {
          return yield* new HttpApiError.Forbidden();
        }

        yield* webAuth.logout(request.cookies[cookieName]);
        return yield* HttpServerResponse.expireCookie(
          HttpServerResponse.empty({ headers: { "cache-control": "no-store" } }),
          cookieName,
          webCookieOptions(secureCookies, "/"),
        ).pipe(Effect.orDie);
      }),
    });
  }),
).pipe(Layer.provide([WebAuthService.layer, WebSessionAuthLayer]));
