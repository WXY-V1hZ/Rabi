import type { UserCode } from "@rabi/contracts";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { Effect, Option } from "effect";
import { Db } from "../db/index.ts";
import { devicePairings } from "../db/schema.ts";

export const previewPairing = Effect.fnUntraced(function* (userCode: typeof UserCode.Type) {
  const db = yield* Db;
  const [pairing] = yield* db
    .select({ deviceName: devicePairings.requestedDeviceName })
    .from(devicePairings)
    .where(
      and(
        eq(devicePairings.userCode, userCode),
        isNull(devicePairings.approvedAt),
        gt(devicePairings.expiresAt, sql`now()`),
      ),
    );
  return Option.fromNullishOr(pairing);
});
