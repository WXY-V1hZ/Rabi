import { createHash, randomBytes, randomUUID } from "node:crypto";
import { UserId } from "@rabi/contracts";
import type { UserCode, WebSessionIdentity } from "@rabi/contracts";
import { and, eq, gt, sql } from "drizzle-orm";
import { Context, Data, Effect, Layer, Option } from "effect";
import { Db } from "../db/index.ts";
import { oauthIdentities, oauthLoginAttempts, users, webSessions } from "../db/schema.ts";
import { OAuthProviderService } from "./OAuthProvider/index.ts";
import type { OAuthIdentity, OAuthLoginError } from "./OAuthProvider/provider.ts";

export const loginAttemptSeconds = 10 * 60;
export const sessionSeconds = 7 * 24 * 60 * 60;

const sessionExpiry = sql`clock_timestamp() + make_interval(secs => ${sessionSeconds})`;
const newWebToken = () => randomBytes(32).toString("base64url");
const webTokenPattern = /^[A-Za-z0-9_-]{43}$/;
const webTokenDigest = (token: string) => createHash("sha256").update(token).digest();

type WebSession = typeof WebSessionIdentity.Type & {
  readonly userId: typeof UserId.Type;
};

class InvalidLoginAttempt extends Data.TaggedError("InvalidLoginAttempt") {}

class WebLoginFailed extends Data.TaggedError("WebLoginFailed")<{
  reason: OAuthLoginError["reason"];
  userCode: string | null;
}> {}

export class WebAuthService extends Context.Service<WebAuthService>()(
  "rabi/server/WebAuthService",
  {
    make: Effect.gen(function* () {
      const db = yield* Db;
      const providers = yield* OAuthProviderService;

      const signIn = Effect.fnUntraced(function* (
        { provider, providerUserId, providerUsername }: OAuthIdentity,
        token: string,
      ) {
        yield* db
          .transaction(
            (tx) =>
              Effect.gen(function* () {
                // Serialize first sign-in for the same OAuth identity.
                const identityKey = JSON.stringify([provider, providerUserId]);
                yield* tx.execute(
                  sql`select pg_advisory_xact_lock(hashtextextended(${identityKey}, 0))`,
                );
                const [identity] = yield* tx
                  .update(oauthIdentities)
                  .set({ providerUsername })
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
                  yield* tx
                    .insert(oauthIdentities)
                    .values({ provider, providerUserId, userId, providerUsername });
                }

                yield* tx
                  .insert(webSessions)
                  .values({ tokenDigest: webTokenDigest(token), userId, expiresAt: sessionExpiry });
              }),
            { isolationLevel: "read committed" },
          )
          .pipe(Effect.orDie);
      });

      return {
        beginLogin: Effect.fnUntraced(function* ({
          provider,
          redirectUri,
          userCode,
        }: {
          provider: string;
          redirectUri: string;
          userCode?: typeof UserCode.Type;
        }) {
          const strategy = yield* providers.resolve(provider);
          const state = newWebToken();
          const browserNonce = newWebToken();
          const { authorizationUrl, codeVerifier } = yield* strategy.beginLogin({
            state,
            redirectUri,
          });

          yield* db
            .insert(oauthLoginAttempts)
            .values({
              state,
              provider,
              browserNonceDigest: webTokenDigest(browserNonce),
              codeVerifier,
              pairingUserCode: userCode ?? null,
              expiresAt: sql`clock_timestamp() + make_interval(secs => ${loginAttemptSeconds})`,
            })
            .pipe(Effect.orDie);

          return { authorizationUrl, state, browserNonce };
        }),
        completeLogin: Effect.fnUntraced(function* ({
          provider,
          redirectUri,
          state,
          browserNonce,
          parameters,
        }: {
          provider: string;
          redirectUri: string;
          state: string;
          browserNonce: string | undefined;
          parameters: URLSearchParams;
        }) {
          if (
            !webTokenPattern.test(state) ||
            browserNonce === undefined ||
            !webTokenPattern.test(browserNonce)
          ) {
            return yield* new InvalidLoginAttempt();
          }

          const [attempt] = yield* db
            .delete(oauthLoginAttempts)
            .where(
              and(
                eq(oauthLoginAttempts.state, state),
                eq(oauthLoginAttempts.provider, provider),
                eq(oauthLoginAttempts.browserNonceDigest, webTokenDigest(browserNonce)),
                gt(oauthLoginAttempts.expiresAt, sql`clock_timestamp()`),
              ),
            )
            .returning({
              codeVerifier: oauthLoginAttempts.codeVerifier,
              userCode: oauthLoginAttempts.pairingUserCode,
            })
            .pipe(Effect.orDie);
          if (attempt === undefined) return yield* new InvalidLoginAttempt();

          const { codeVerifier, userCode } = attempt;
          const identity = yield* providers.resolve(provider).pipe(
            Effect.flatMap((strategy) =>
              strategy.completeLogin({ state, redirectUri, parameters, codeVerifier }),
            ),
            Effect.mapError(({ reason }) => new WebLoginFailed({ reason, userCode })),
          );
          if (identity.provider !== provider) {
            return yield* Effect.die(new Error("OAuth strategy returned a different provider"));
          }

          const token = newWebToken();
          yield* signIn(identity, token);
          return { token, userCode };
        }),
        getSession: Effect.fnUntraced(function* (token: string | undefined) {
          if (token === undefined || !webTokenPattern.test(token)) return Option.none<WebSession>();

          // Check expiry after taking the row lock, even when another request was renewing it.
          const lockedSession = db.$with("locked_web_session").as(
            db
              .select({ tokenDigest: webSessions.tokenDigest, expiresAt: webSessions.expiresAt })
              .from(webSessions)
              .where(eq(webSessions.tokenDigest, webTokenDigest(token)))
              .for("update"),
          );

          const renewedSession = db.$with("renewed_web_session").as(
            db
              .update(webSessions)
              .set({ expiresAt: sql`greatest(${webSessions.expiresAt}, ${sessionExpiry})` })
              .from(lockedSession)
              .where(
                and(
                  eq(webSessions.tokenDigest, lockedSession.tokenDigest),
                  gt(lockedSession.expiresAt, sql`clock_timestamp()`),
                ),
              )
              .returning({ userId: webSessions.userId }),
          );

          const [session] = yield* db
            .with(lockedSession, renewedSession)
            .select({
              userId: renewedSession.userId,
              provider: oauthIdentities.provider,
              providerUsername: oauthIdentities.providerUsername,
            })
            .from(renewedSession)
            .leftJoin(oauthIdentities, eq(oauthIdentities.userId, renewedSession.userId))
            .limit(1)
            .pipe(Effect.orDie);

          if (session === undefined) return Option.none<WebSession>();
          const { userId, provider, providerUsername } = session;
          if (provider === null || providerUsername === null) {
            return yield* Effect.die(new Error("Web session has no OAuth identity"));
          }
          return Option.some({ userId, provider, providerUsername });
        }),
        logout: Effect.fnUntraced(function* (token: string | undefined) {
          if (token !== undefined && webTokenPattern.test(token)) {
            yield* db
              .delete(webSessions)
              .where(eq(webSessions.tokenDigest, webTokenDigest(token)))
              .pipe(Effect.orDie);
          }
        }),
      };
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
