import { Cause, Data, Effect } from "effect";
import { SqlError } from "effect/sql";

export class DatabaseUnavailable extends Data.TaggedError("DatabaseUnavailable")<{
  cause: SqlError.SqlError;
}> {}

export function databaseFailure(
  error: SqlError.SqlError | { readonly _tag: "EffectDrizzleQueryError"; readonly cause: unknown },
) {
  // Drizzle 将驱动错误封装为单个 Fail，事务本身也可能直接返回 SqlError。
  const wrapped = error.cause;
  const reason =
    Cause.isCause(wrapped) && wrapped.reasons.length === 1 ? wrapped.reasons[0] : undefined;
  const cause = SqlError.isSqlError(error)
    ? error
    : reason && Cause.isFailReason(reason)
      ? reason.error
      : undefined;
  if (SqlError.isSqlError(cause) && cause.isRetryable) {
    return Effect.logWarning("数据库暂不可用", cause.reason._tag).pipe(
      Effect.andThen(Effect.fail(new DatabaseUnavailable({ cause }))),
    );
  }
  return Effect.die(error);
}
