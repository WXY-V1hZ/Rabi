import { CurrentUserId, RabiApi, WebAuth } from "@rabi/contracts";
import type { WebLoginError } from "@rabi/contracts";
import { Duration, Effect, Layer, Option } from "effect";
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

const callbackPath = WebAuth.endpoints.githubCallback.path;
const redirectHeaders = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

function loginCookieName(state: string, secure: boolean) {
  return `${secure ? "__Secure-" : ""}rabi-login-${state}`;
}

function redirectToWeb(userCode: string | null, error?: typeof WebLoginError.Type) {
  const query = new URLSearchParams();
  if (userCode !== null) query.set("userCode", userCode);
  if (error !== undefined) query.set("loginError", error);
  const path = userCode === null ? "/" : "/device/auth";
  const location = query.size === 0 ? path : `${path}?${query.toString()}`;
  return HttpServerResponse.redirect(location, { headers: redirectHeaders });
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
          .beginLogin({ provider: "github", redirectUri, userCode: query.userCode })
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
            provider: "github",
            redirectUri,
            state,
            browserNonce: request.cookies[cookieName],
            parameters: new URL(request.url, origin).searchParams,
          })
          .pipe(
            Effect.flatMap(({ token, userCode }) =>
              setWebSessionCookie(redirectToWeb(userCode), token, secureCookies).pipe(
                Effect.flatMap(expireLoginCookie),
              ),
            ),
            Effect.catchTags({
              InvalidLoginAttempt: () => Effect.succeed(redirectToWeb(null, "invalid_attempt")),
              WebLoginFailed: ({ reason, userCode }) =>
                expireLoginCookie(redirectToWeb(userCode, reason)),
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
