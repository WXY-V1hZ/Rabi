import { Effect } from "effect";
import { HttpApiError } from "effect/http-api";
import type { DatabaseUnavailable } from "../db/errors.ts";

export const databaseResponse = <A, E, R>(op: Effect.Effect<A, E | DatabaseUnavailable, R>) =>
  op.pipe(
    Effect.catchTag("DatabaseUnavailable", () =>
      Effect.fail(new HttpApiError.ServiceUnavailable()),
    ),
  );
