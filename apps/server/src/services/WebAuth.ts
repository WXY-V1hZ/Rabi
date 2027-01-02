import { createHash, randomBytes, randomUUID } from "node:crypto";
import { UserId } from "@rabi/contracts";
import { and, eq, gt, sql } from "drizzle-orm";
import { Context, Data, Effect, Layer, Option } from "effect";
import { databaseFailure } from "../db/errors.ts";
import { Db } from "../db/index.ts";
import { oauthLoginAttempts, users, webSessions } from "../db/schema.ts";
import type { GithubIdentity, OAuthLoginError } from "./GithubOAuth.ts";
import { GithubOAuth } from "./GithubOAuth.ts";

export const loginAttemptSeconds = 10 * 60;
export const sessionSeconds = 7 * 24 * 60 * 60;

const sessionRenewIntervalSeconds = 24 * 60 * 60;
const sessionNeedsRenewal = sql<boolean>`${webSessions.expiresAt} <= clock_timestamp() + make_interval(secs => ${sessionSeconds - sessionRenewIntervalSeconds})`;

const githubProvider = "github";
const sessionExpiry = sql`clock_timestamp() + make_interval(secs => ${sessionSeconds})`;
const newWebToken = () => randomBytes(32).toString("base64url");
const webTokenPattern = /^[A-Za-z0-9_-]{43}$/;
const webTokenDigest = (token: string) => createHash("sha256").update(token).digest();
const activeSessionForToken = (token: string) =>
  and(
    eq(webSessions.tokenDigest, webTokenDigest(token)),
    gt(webSessions.expiresAt, sql`clock_timestamp()`),
  );

class InvalidLoginAttempt extends Data.TaggedError("InvalidLoginAttempt") {}

class WebLoginFailed extends Data.TaggedError("WebLoginFailed")<{
  reason: OAuthLoginError["reason"];
  redirect: string | null;
}> {}

export class WebAuthService extends Context.Service<WebAuthService>()(
  "rabi/server/WebAuthService",
  {
    make: Effect.gen(function* () {
      const db = yield* Db;
      const github = yield* GithubOAuth;

      const signIn = Effect.fnUntraced(function* (
        { providerUserId, providerUsername }: GithubIdentity,
        token: string,
      ) {
        yield* db
          .transaction(
            (tx) =>
              Effect.gen(function* () {
                const [user] = yield* tx
                  .insert(users)
                  .values({
                    id: UserId.make(randomUUID()),
                    provider: githubProvider,
                    providerUserId,
                    providerUsername,
                  })
                  .onConflictDoUpdate({
                    target: [users.provider, users.providerUserId],
                    set: { providerUsername },
                  })
                  .returning({ userId: users.id });
                if (user === undefined) {
                  return yield* Effect.die(new Error("OAuth account upsert returned no row"));
                }

                yield* tx.insert(webSessions).values({
                  tokenDigest: webTokenDigest(token),
                  userId: user.userId,
                  expiresAt: sessionExpiry,
                });
              }),
            { isolationLevel: "read committed" },
          )
          .pipe(Effect.catch(databaseFailure));
      });

      return {
        beginLogin: Effect.fnUntraced(function* ({
          redirectUri,
          redirect,
        }: {
          redirectUri: string;
          redirect?: string;
        }) {
          const state = newWebToken();
          const browserNonce = newWebToken();
          const { authorizationUrl, codeVerifier } = yield* github.beginLogin({
            state,
            redirectUri,
          });

          yield* db
            .insert(oauthLoginAttempts)
            .values({
              state,
              provider: githubProvider,
              browserNonceDigest: webTokenDigest(browserNonce),
              codeVerifier,
              redirect: redirect ?? null,
              expiresAt: sql`clock_timestamp() + make_interval(secs => ${loginAttemptSeconds})`,
            })
            .pipe(Effect.catch(databaseFailure));

          return { authorizationUrl, state, browserNonce };
        }),
        completeLogin: Effect.fnUntraced(function* ({
          redirectUri,
          state,
          browserNonce,
          parameters,
        }: {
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
                eq(oauthLoginAttempts.provider, githubProvider),
                eq(oauthLoginAttempts.browserNonceDigest, webTokenDigest(browserNonce)),
                gt(oauthLoginAttempts.expiresAt, sql`clock_timestamp()`),
              ),
            )
            .returning({
              codeVerifier: oauthLoginAttempts.codeVerifier,
              redirect: oauthLoginAttempts.redirect,
            })
            .pipe(Effect.catch(databaseFailure));
          if (attempt === undefined) return yield* new InvalidLoginAttempt();

          const { codeVerifier, redirect } = attempt;
          const identity = yield* github
            .completeLogin({ state, redirectUri, parameters, codeVerifier })
            .pipe(Effect.mapError(({ reason }) => new WebLoginFailed({ reason, redirect })));

          const token = newWebToken();
          yield* signIn(identity, token);
          return { token, redirect };
        }),
        validateSession: Effect.fnUntraced(function* (token: string, options: { renew: boolean }) {
          if (!webTokenPattern.test(token)) return Option.none();

          const active = activeSessionForToken(token);
          const [session] = yield* db
            .select({ userId: webSessions.userId, needsRenewal: sessionNeedsRenewal })
            .from(webSessions)
            .where(active);
          if (!session) return Option.none();
          if (!options.renew || !session.needsRenewal) {
            return Option.some({ userId: session.userId, renewed: false });
          }

          const [updated] = yield* db
            .update(webSessions)
            .set({ expiresAt: sessionExpiry })
            .where(and(active, sessionNeedsRenewal))
            .returning({ userId: webSessions.userId });
          if (updated) return Option.some({ userId: updated.userId, renewed: true });

          // 其他请求可能已续期，需重新确认会话是否仍然有效。
          const [current] = yield* db
            .select({ userId: webSessions.userId })
            .from(webSessions)
            .where(active);
          return current ? Option.some({ userId: current.userId, renewed: false }) : Option.none();
        }, Effect.catch(databaseFailure)),
        getAccount: Effect.fnUntraced(function* (userId: typeof UserId.Type) {
          const [identity] = yield* db
            .select({
              userId: users.id,
              provider: users.provider,
              providerUsername: users.providerUsername,
            })
            .from(users)
            .where(eq(users.id, userId))
            .pipe(Effect.catch(databaseFailure));

          if (identity === undefined) {
            return yield* Effect.die(new Error("Web session refers to a missing account"));
          }
          return identity;
        }),
        logout: Effect.fnUntraced(function* (token: string | undefined) {
          if (token !== undefined && webTokenPattern.test(token)) {
            yield* db
              .delete(webSessions)
              .where(eq(webSessions.tokenDigest, webTokenDigest(token)))
              .pipe(Effect.catch(databaseFailure));
          }
        }),
      };
    }),
  },
) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide([Db.layer, GithubOAuth.layer]),
  );
}
