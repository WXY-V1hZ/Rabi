import { DirectoryError, type UserId, type DeviceId } from "@rabi/contracts";
import { Context, Effect, Layer } from "effect";
import { and, eq } from "drizzle-orm";
import { databaseFailure } from "../db/errors.ts";
import { Db } from "../db/index.ts";
import { devices } from "../db/schema.ts";
import { DeviceConnections } from "./DeviceConnections.ts";

export class DeviceManagement extends Context.Service<DeviceManagement>()(
  "rabi/server/DeviceManagement",
  {
    make: Effect.gen(function* () {
      const db = yield* Db;
      const connections = yield* DeviceConnections;
      return {
        list: Effect.fnUntraced(function* (userId: typeof UserId.Type) {
          const rows = yield* db
            .select({ deviceId: devices.id, name: devices.name })
            .from(devices)
            .where(eq(devices.userId, userId))
            .orderBy(devices.name, devices.registeredAt, devices.id)
            .pipe(Effect.catch(databaseFailure));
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
        browse: Effect.fnUntraced(function* (
          userId: typeof UserId.Type,
          deviceId: typeof DeviceId.Type,
          path: string | null,
        ) {
          const [owned] = yield* db
            .select({ id: devices.id })
            .from(devices)
            .where(and(eq(devices.id, deviceId), eq(devices.userId, userId)))
            .pipe(Effect.catch(databaseFailure));
          if (!owned) return yield* new DirectoryError({ reason: "offline" });
          return yield* connections.browse(deviceId, path);
        }),
        remove: Effect.fnUntraced(function* (
          userId: typeof UserId.Type,
          deviceId: typeof DeviceId.Type,
        ) {
          yield* Effect.uninterruptible(
            Effect.gen(function* () {
              const [removed] = yield* db
                .delete(devices)
                .where(and(eq(devices.id, deviceId), eq(devices.userId, userId)))
                .returning({ id: devices.id })
                .pipe(Effect.catch(databaseFailure));
              if (removed) yield* connections.revoke(removed.id);
            }),
          );
        }),
      };
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make).pipe(
    Layer.provide([Db.layer, DeviceConnections.layer]),
  );
}
