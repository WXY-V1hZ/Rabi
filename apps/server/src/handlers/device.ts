import { CurrentUserId, PairingUnavailable, RabiApi } from "@rabi/contracts";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { Db } from "../db/index.ts";
import { devicePairings } from "../db/schema.ts";

const pairingHasNotExpired = gt(devicePairings.expiresAt, sql`clock_timestamp()`);

export const DeviceHandlers = HttpApiBuilder.group(RabiApi, "device", (handlers) =>
  handlers.handleAll({
    preview: Effect.fnUntraced(function* ({ payload }) {
      const db = yield* Db;
      const [pairing] = yield* db
        .select({ deviceName: devicePairings.deviceName })
        .from(devicePairings)
        .where(
          and(
            eq(devicePairings.userCode, payload.userCode),
            isNull(devicePairings.approvedUserId),
            pairingHasNotExpired,
          ),
        )
        .pipe(Effect.orDie);

      if (pairing === undefined) return yield* new PairingUnavailable({});
      return pairing;
    }),
    approve: Effect.fnUntraced(function* ({ payload: { userCode, deviceName } }) {
      const db = yield* Db;
      const userId = yield* CurrentUserId;
      const pairingByCode = eq(devicePairings.userCode, userCode);

      yield* db
        .transaction(
          (tx) =>
            Effect.gen(function* () {
              const [pairing] = yield* tx
                .select({
                  approvedUserId: devicePairings.approvedUserId,
                  deviceName: devicePairings.deviceName,
                })
                .from(devicePairings)
                .where(pairingByCode)
                .for("update");

              if (pairing === undefined) return yield* new PairingUnavailable({});

              // 等待行锁期间，配对可能已经过期。取得锁后再检查有效期。
              const unexpiredPairing = and(pairingByCode, pairingHasNotExpired);
              if (pairing.approvedUserId === null) {
                const [approved] = yield* tx
                  .update(devicePairings)
                  .set({ approvedUserId: userId, deviceName })
                  .where(unexpiredPairing)
                  .returning({ userCode: devicePairings.userCode });

                if (approved === undefined) return yield* new PairingUnavailable({});
                return;
              }

              if (pairing.approvedUserId !== userId || pairing.deviceName !== deviceName) {
                return yield* new PairingUnavailable({});
              }

              const [existingApproval] = yield* tx
                .select({ userCode: devicePairings.userCode })
                .from(devicePairings)
                .where(unexpiredPairing);

              if (existingApproval === undefined) return yield* new PairingUnavailable({});
            }),
          { isolationLevel: "read committed" },
        )
        .pipe(Effect.catchTags({ EffectDrizzleQueryError: Effect.die, SqlError: Effect.die }));
    }),
  }),
);
