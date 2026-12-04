import { drizzle } from "drizzle-orm/node-postgres";
import { Context, DateTime, Duration, Effect, Layer, Redacted } from "effect";
import { randomBytes } from "node:crypto";
import { BaseError } from "protocol/errors";
import { digestExecutorAccessToken } from "../auth/executorToken.ts";
import { PostgresPool } from "../db/PostgresPools.ts";
import { executor } from "../db/schema/executor.ts";

const credentialLifetime = Duration.days(30);

class ExecutorIdentityAlreadyRegistered extends BaseError<"ExecutorIdentityAlreadyRegistered"> {
  constructor() {
    super("ExecutorIdentityAlreadyRegistered", "Executor 身份已注册");
  }
}

class ExecutorRegistrationFailed extends BaseError<"ExecutorRegistrationFailed"> {
  constructor(options: { readonly cause: unknown }) {
    super("ExecutorRegistrationFailed", "写入 Executor 注册记录失败", options);
  }
}

const makeExecutorRegistration = Effect.gen(function* () {
  const pool = yield* PostgresPool;
  const db = drizzle({ client: pool });

  const register = Effect.fnUntraced(function* (input: {
    readonly userId: string;
    readonly identitySecretDigest: string;
  }) {
    const now = yield* DateTime.now;
    const expiresAt = DateTime.addDuration(now, credentialLifetime);
    const accessToken = Redacted.make(randomBytes(32).toString("base64url"));
    const [row] = yield* Effect.tryPromise({
      try: () =>
        db
          .insert(executor)
          .values({
            userId: input.userId,
            executorIdentitySecretDigest: input.identitySecretDigest,
            accessTokenDigest: digestExecutorAccessToken(
              Redacted.value(accessToken),
            ),
            accessTokenExpiresAt: DateTime.toDateUtc(expiresAt),
          })
          .onConflictDoNothing({
            target: executor.executorIdentitySecretDigest,
          })
          .returning({ executorId: executor.id })
          .execute(),
      catch: (cause) => new ExecutorRegistrationFailed({ cause }),
    });
    if (row === undefined) {
      return yield* new ExecutorIdentityAlreadyRegistered();
    }
    return {
      executorId: row.executorId,
      accessToken,
      expiresIn: credentialLifetime,
    };
  });
  return {
    /**
     * 将实例身份绑定到已授权账号，返回 Executor ID、连接令牌与有效期。
     * 身份已注册时以 `ExecutorIdentityAlreadyRegistered` 失败，数据库写入失败时产生 `ExecutorRegistrationFailed`。
     */
    register,
  };
});

/** 管理 Executor 注册记录与首次连接凭据签发。 */
export class ExecutorRegistration extends Context.Service<ExecutorRegistration>()(
  "server/services/ExecutorRegistration",
  { make: makeExecutorRegistration },
) {
  /** 使用 PostgreSQL 连接池装配 Executor 注册服务。 */
  static readonly layer = Layer.effect(this, this.make).pipe(
    Layer.provide(PostgresPool.layer),
  );
}
