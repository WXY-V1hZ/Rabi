import {
  type UserId,
  DeviceAccessToken,
  DeviceCode,
  DeviceId,
  PairingUnavailable,
} from "@rabi/contracts";
import { Context, Effect, Layer, Redacted } from "effect";
import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { databaseFailure } from "../db/errors.ts";
import { Db } from "../db/index.ts";
import { devicePairings, devices } from "../db/schema.ts";
import { decodeSecret, encodeSecret, generateUserCode, newSecret, secretDigest } from "../utils.ts";

const pairingLifetimeSeconds = 600;
const pairingPollIntervalSeconds = 5;
const pairingHasNotExpired = sql`${devicePairings.expiresAt} > clock_timestamp()`;

export class DevicePairing extends Context.Service<DevicePairing>()("rabi/server/DevicePairing", {
  make: Effect.gen(function* () {
    const db = yield* Db;

    const lockActivePairing = Effect.fnUntraced(function* (
      tx: Pick<typeof db, "select">,
      condition: SQL,
    ) {
      const [pairing] = yield* tx
        .select({
          userCode: devicePairings.userCode,
          approvedUserId: devicePairings.approvedUserId,
          deviceName: devicePairings.deviceName,
        })
        .from(devicePairings)
        .where(condition)
        .for("update");

      if (pairing === undefined) return yield* new PairingUnavailable({});

      // 等待行锁期间配对可能过期，拿到锁后需重新检查。
      const [unexpired] = yield* tx
        .select({ userCode: devicePairings.userCode })
        .from(devicePairings)
        .where(and(eq(devicePairings.userCode, pairing.userCode), pairingHasNotExpired));

      if (unexpired === undefined) return yield* new PairingUnavailable({});
      return pairing;
    });
    return {
      start: Effect.fnUntraced(function* (deviceName: string) {
        while (true) {
          const userCode = generateUserCode();
          const deviceCodeBytes = newSecret();

          const [created] = yield* db
            .insert(devicePairings)
            .values({
              userCode,
              deviceCodeDigest: secretDigest(deviceCodeBytes),
              deviceName,
              expiresAt: sql`clock_timestamp() + make_interval(secs => ${pairingLifetimeSeconds})`,
            })
            .onConflictDoNothing()
            .returning({ userCode: devicePairings.userCode })
            .pipe(Effect.catch(databaseFailure));

          if (created === undefined) continue;

          return {
            userCode,
            deviceCode: Redacted.make(DeviceCode.from.make(encodeSecret(deviceCodeBytes))),
            expiresInSeconds: pairingLifetimeSeconds,
            pollIntervalSeconds: pairingPollIntervalSeconds,
          };
        }
      }),
      exchange: Effect.fnUntraced(function* (deviceCode: typeof DeviceCode.Type) {
        const digest = secretDigest(decodeSecret(Redacted.value(deviceCode)));
        return yield* db
          .transaction(
            (tx) =>
              Effect.gen(function* () {
                const pairing = yield* lockActivePairing(
                  tx,
                  eq(devicePairings.deviceCodeDigest, digest),
                );
                if (pairing.approvedUserId === null) return { status: "pending" as const };

                const deviceId = DeviceId.make(randomUUID());
                const accessTokenBytes = newSecret();

                yield* tx.insert(devices).values({
                  id: deviceId,
                  userId: pairing.approvedUserId,
                  name: pairing.deviceName,
                  registeredAt: sql`clock_timestamp()`,
                  accessTokenDigest: secretDigest(accessTokenBytes),
                });

                yield* tx
                  .update(devicePairings)
                  .set({ deviceCodeDigest: null })
                  .where(eq(devicePairings.userCode, pairing.userCode));

                return {
                  status: "ok" as const,
                  deviceId,
                  accessToken: Redacted.make(
                    DeviceAccessToken.from.make(encodeSecret(accessTokenBytes)),
                  ),
                };
              }),
            { isolationLevel: "read committed" },
          )
          .pipe(
            Effect.catchTags({
              EffectDrizzleQueryError: databaseFailure,
              SqlError: databaseFailure,
            }),
          );
      }),
      preview: Effect.fnUntraced(function* (userCode: string) {
        const [pairing] = yield* db
          .select({ deviceName: devicePairings.deviceName })
          .from(devicePairings)
          .where(
            and(
              eq(devicePairings.userCode, userCode),
              isNull(devicePairings.approvedUserId),
              pairingHasNotExpired,
            ),
          )
          .pipe(Effect.catch(databaseFailure));

        if (pairing === undefined) return yield* new PairingUnavailable({});
        return pairing;
      }),
      approve: Effect.fnUntraced(function* (
        userId: typeof UserId.Type,
        userCode: string,
        deviceName: string,
      ) {
        const pairingByCode = eq(devicePairings.userCode, userCode);
        yield* db
          .transaction(
            (tx) =>
              Effect.gen(function* () {
                const pairing = yield* lockActivePairing(tx, pairingByCode);
                if (pairing.approvedUserId === null) {
                  const [approved] = yield* tx
                    .update(devicePairings)
                    .set({ approvedUserId: userId, deviceName })
                    .where(and(pairingByCode, pairingHasNotExpired))
                    .returning({ userCode: devicePairings.userCode });
                  if (!approved) return yield* new PairingUnavailable({});
                  return;
                }

                if (pairing.approvedUserId !== userId || pairing.deviceName !== deviceName) {
                  return yield* new PairingUnavailable({});
                }
              }),
            { isolationLevel: "read committed" },
          )
          .pipe(
            Effect.catchTags({
              EffectDrizzleQueryError: databaseFailure,
              SqlError: databaseFailure,
            }),
          );
      }),
    };
  }),
}) {
  static readonly layer = Layer.effect(this, this.make).pipe(Layer.provide(Db.layer));
}
