import { Duration, Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import { sessionSeconds } from "../services/WebAuth.ts";

export const webCookieOptions = (secure: boolean, path: string) =>
  ({ httpOnly: true, secure, sameSite: "lax", path }) as const;

export const sessionCookieName = (secure: boolean) =>
  secure ? "__Host-rabi-session" : "rabi-session";

export const setWebSessionCookie = (
  response: HttpServerResponse.HttpServerResponse,
  token: string,
  secure: boolean,
) =>
  HttpServerResponse.setCookie(response, sessionCookieName(secure), token, {
    ...webCookieOptions(secure, "/"),
    maxAge: Duration.seconds(sessionSeconds),
  }).pipe(Effect.orDie);
