import { createHash, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { Duration, Effect } from "effect";
import { HttpServerResponse } from "effect/http";

const sessionSeconds = 7 * 24 * 60 * 60;

export const sessionExpiry = sql`clock_timestamp() + make_interval(secs => ${sessionSeconds})`;

export const newWebToken = () => randomBytes(32).toString("base64url");
export const webTokenPattern = /^[A-Za-z0-9_-]{43}$/;
export const webTokenDigest = (token: string) => createHash("sha256").update(token).digest();

export const webCookieOptions = (secure: boolean, path: string) =>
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

export const clearWebSessionCookie = (
  response: HttpServerResponse.HttpServerResponse,
  secure: boolean,
) =>
  HttpServerResponse.expireCookie(
    response,
    sessionCookieName(secure),
    webCookieOptions(secure, "/"),
  ).pipe(Effect.orDie);
