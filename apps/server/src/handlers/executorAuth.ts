import {
  CurrentDeviceId,
  DeviceAccessToken,
  DeviceCode,
  DeviceId,
  PairingUnavailable,
  RabiApi,
} from "@rabi/contracts";
import { Effect, Layer, Redacted } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { randomUUID } from "node:crypto";
import { devicePairings, devices } from "../db/schema.ts";
import { and, eq, sql } from "drizzle-orm";
import { Db } from "../db/index.ts";
import { DeviceAuthLayer } from "../midwares.ts";
import { decodeSecret, encodeSecret, generateUserCode, newSecret, secretDigest } from "../utils.ts";

const pairingLifetimeSeconds = 600;
const pairingPollIntervalSeconds = 5;
const pairingHasNotExpired = sql`${devicePairings.expiresAt} > clock_timestamp()`;

export const ExecutorAuthHandlers = HttpApiBuilder.group(RabiApi, "executorAuth", (handlers) =>
  Effect.gen(function* () {
    const db = yield* Db;
    return handlers.handleAll({
      pair: Effect.fnUntraced(function* ({ payload }) {
        while (true) {
          const userCode = generateUserCode();
          const deviceCodeBytes = newSecret();

          const [created] = yield* db
            .insert(devicePairings)
            .values({
              userCode,
              deviceCodeDigest: secretDigest(deviceCodeBytes),
              deviceName: payload.deviceName,
              expiresAt: sql`clock_timestamp() + make_interval(secs => ${pairingLifetimeSeconds})`,
            })
            .onConflictDoNothing()
            .returning({ userCode: devicePairings.userCode })
            .pipe(Effect.orDie);

          if (created === undefined) continue;

          return {
            userCode,
            deviceCode: Redacted.make(DeviceCode.from.make(encodeSecret(deviceCodeBytes))),
            expiresInSeconds: pairingLifetimeSeconds,
            pollIntervalSeconds: pairingPollIntervalSeconds,
          };
        }
      }),
      token: Effect.fnUntraced(function* ({ payload }) {
        const digest = secretDigest(decodeSecret(Redacted.value(payload.deviceCode)));
        return yield* db
          .transaction(
            (tx) =>
              Effect.gen(function* () {
                const [pairing] = yield* tx
                  .select({
                    userCode: devicePairings.userCode,
                    approvedUserId: devicePairings.approvedUserId,
                    deviceName: devicePairings.deviceName,
                  })
                  .from(devicePairings)
                  .where(eq(devicePairings.deviceCodeDigest, digest))
                  .for("update");

                if (pairing === undefined) return yield* new PairingUnavailable({});

                // 加锁后按数据库当前时间复核有效期。
                const [unexpired] = yield* tx
                  .select({ userCode: devicePairings.userCode })
                  .from(devicePairings)
                  .where(and(eq(devicePairings.userCode, pairing.userCode), pairingHasNotExpired));

                if (unexpired === undefined) return yield* new PairingUnavailable({});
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
            // 和现有 approve 一样，数据库错误转为 die，保留 PairingUnavailable 作为预期错误。
            Effect.catchTags({ EffectDrizzleQueryError: Effect.die, SqlError: Effect.die }),
          );
      }),
      check: Effect.fnUntraced(function* () {
        const deviceId = yield* CurrentDeviceId;
        return { deviceId };
      }),
    });
  }),
).pipe(Layer.provide([Db.layer, DeviceAuthLayer]));
