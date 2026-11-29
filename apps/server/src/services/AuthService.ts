import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/node-postgres";
import { Context, Effect, Layer, Redacted } from "effect";
import { BaseError } from "protocol/errors";
import { authOptions } from "../auth/options.ts";
import { AuthConfig } from "../config.ts";
import * as authSchema from "../db/schema/auth.ts";
import { PostgresPool } from "../db/PostgresPools.ts";

class AuthRequestFailed extends BaseError<"AuthRequestFailed"> {
  constructor(options: { readonly cause: unknown }) {
    super("AuthRequestFailed", "处理认证请求失败", options);
  }
}

class SessionLookupFailed extends BaseError<"SessionLookupFailed"> {
  constructor(options: { readonly cause: unknown }) {
    super("SessionLookupFailed", "读取登录会话失败", options);
  }
}

const makeAuth = Effect.gen(function* () {
  const pool = yield* PostgresPool;
  const { secret, publicUrl } = yield* AuthConfig;

  const db = drizzle({ client: pool, schema: authSchema });
  const auth = betterAuth({
    ...authOptions,
    baseURL: publicUrl.origin,
    secret: Redacted.value(secret),
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: authSchema,
      transaction: true,
    }),
  });

  return {
    /** 将认证请求交给 Better Auth，调用异常时以 `AuthRequestFailed` 失败。 */
    handle: (request: Request) =>
      Effect.tryPromise({
        try: () => auth.handler(request),
        catch: (cause) => new AuthRequestFailed({ cause }),
      }),
    /** 查询当前会话的 Rabi 用户 ID。无会话时返回 `null`，查询失败时产生 `SessionLookupFailed`。 */
    getUserId: (headers: Headers) =>
      Effect.tryPromise({
        try: () =>
          auth.api.getSession({
            headers,
            query: { disableCookieCache: true, disableRefresh: true },
          }),
        catch: (cause) => new SessionLookupFailed({ cause }),
      }).pipe(Effect.map((session) => session?.user.id ?? null)),
  };
});

/** 处理 Better Auth 请求，并从有效的网页登录会话获取 Rabi 用户 ID。 */
export class AuthService extends Context.Service<AuthService>()(
  "server/services/AuthService",
  { make: makeAuth },
) {
  /** 使用应用作用域的 PostgreSQL 连接池装配认证服务。 */
  static readonly layer = Layer.effect(AuthService, AuthService.make).pipe(
    Layer.provide(PostgresPool.layer),
  );
}
