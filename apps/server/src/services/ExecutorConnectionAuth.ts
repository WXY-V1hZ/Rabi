import { and, eq, gt, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Context, DateTime, Effect, Layer, Redacted } from "effect";
import { BaseError } from "protocol/errors";
import { digestExecutorAccessToken } from "../auth/executorToken.ts";
import { PostgresPool } from "../db/PostgresPools.ts";
import { executor } from "../db/schema/executor.ts";

class ExecutorConnectionRejected extends BaseError<"ExecutorConnectionRejected"> {
  constructor() {
    super("ExecutorConnectionRejected", "Executor 连接凭据无效");
  }
}

class ExecutorCredentialLookupFailed extends BaseError<"ExecutorCredentialLookupFailed"> {
  constructor(cause: unknown) {
    super("ExecutorCredentialLookupFailed", "查询 Executor 连接凭据失败", {
      cause,
    });
  }
}

/** 在连接升级前校验 Executor 实例和令牌状态。 */
export class ExecutorConnectionAuth extends Context.Service<ExecutorConnectionAuth>()(
  "server/services/ExecutorConnectionAuth",
  {
    make: Effect.gen(function* () {
      const db = drizzle({ client: yield* PostgresPool });

      return {
        /** 验证已校验格式的实例 ID 及令牌，区分凭据被拒绝与数据库故障。 */
        authenticate: Effect.fnUntraced(function* (
          executorId: string,
          token: Redacted.Redacted<string>,
        ) {
          const now = yield* DateTime.now;
          const [row] = yield* Effect.tryPromise({
            try: () =>
              db
                .select({ executorId: executor.id })
                .from(executor)
                .where(
                  and(
                    eq(executor.id, executorId),
                    eq(
                      executor.accessTokenDigest,
                      digestExecutorAccessToken(Redacted.value(token)),
                    ),
                    gt(executor.accessTokenExpiresAt, DateTime.toDateUtc(now)),
                    isNull(executor.accessTokenRevokedAt),
                    isNull(executor.unboundAt),
                  ),
                )
                .execute(),
            catch: (cause) => new ExecutorCredentialLookupFailed(cause),
          });
          if (row === undefined) return yield* new ExecutorConnectionRejected();
        }, Effect.asVoid),
      };
    }),
  },
) {
  /** 使用应用作用域的 PostgreSQL 连接池查询已登记的凭据。 */
  static readonly layer = Layer.effect(this, this.make).pipe(
    Layer.provide(PostgresPool.layer),
  );
}
