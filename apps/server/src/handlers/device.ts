import {
  DirectoryError,
  AccountChanged,
  CurrentUserId,
  PairingUnavailable,
  RabiApi,
} from "@rabi/contracts";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { Db } from "../db/index.ts";
import { DeviceConnections } from "../services/DeviceConnections.ts";
import { devicePairings, devices } from "../db/schema.ts";
import { WebSessionAuthLayer } from "../midwares.ts";

const pairingHasNotExpired = gt(devicePairings.expiresAt, sql`clock_timestamp()`);

export const DeviceHandlers = HttpApiBuilder.group(RabiApi, "device", (handlers) =>
  Effect.gen(function* () {
    const db = yield* Db;

    const connections = yield* DeviceConnections;
    return handlers.handleAll({
      list: Effect.fnUntraced(function* () {
        const userId = yield* CurrentUserId;
        const rows = yield* db
          .select({ deviceId: devices.id, name: devices.name })
          .from(devices)
          .where(eq(devices.userId, userId))
          .orderBy(devices.name, devices.registeredAt, devices.id)
          .pipe(Effect.orDie);
        const counts = new Map<string, number>();
        const items = [];
        for (const { deviceId, name } of rows) {
          const index = counts.get(name) ?? 0;
          counts.set(name, index + 1);
          items.push({
            deviceId,
            name: index === 0 ? name : `${name}(${index})`,
            online: yield* connections.isOnline(deviceId),
          });
        }
        return { userId, devices: items };
      }),
      browse: Effect.fnUntraced(function* ({ payload: { deviceId, expectedUserId, path } }) {
        const userId = yield* CurrentUserId;
        if (userId !== expectedUserId) return yield* new AccountChanged({});
        const [owned] = yield* db
          .select({ id: devices.id })
          .from(devices)
          .where(and(eq(devices.id, deviceId), eq(devices.userId, userId)))
          .pipe(Effect.orDie);
        if (!owned) return yield* new DirectoryError({ reason: "offline" });
        return yield* connections.browse(deviceId, path);
      }),
      remove: Effect.fnUntraced(function* ({ payload: { deviceId, expectedUserId } }) {
        const userId = yield* CurrentUserId;
        if (userId !== expectedUserId) return yield* new AccountChanged({});
        yield* Effect.uninterruptible(
          Effect.gen(function* () {
            const [removed] = yield* db
              .delete(devices)
              .where(and(eq(devices.id, deviceId), eq(devices.userId, userId)))
              .returning({ id: devices.id })
              .pipe(Effect.orDie);
            if (removed) yield* connections.revoke(removed.id);
          }),
        );
      }),
      preview: Effect.fnUntraced(function* ({ payload }) {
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
      approve: Effect.fnUntraced(function* ({ payload: { userCode, deviceName, expectedUserId } }) {
        const userId = yield* CurrentUserId;
        if (userId !== expectedUserId) {
          return yield* new AccountChanged({});
        }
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
    });
  }),
).pipe(Layer.provide([Db.layer, WebSessionAuthLayer, DeviceConnections.layer]));
