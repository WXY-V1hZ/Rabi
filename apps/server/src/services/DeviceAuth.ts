import { DeviceAccessToken, InvalidDeviceCredential } from "@rabi/contracts";
import { eq } from "drizzle-orm";
import { Context, Effect, Layer, Redacted, Schema } from "effect";
import { databaseFailure } from "../db/errors.ts";
import { Db } from "../db/index.ts";
import { devices } from "../db/schema.ts";
import { decodeSecret, secretDigest } from "../utils.ts";

export class DeviceAuthService extends Context.Service<DeviceAuthService>()(
  "rabi/server/DeviceAuthService",
  {
    make: Effect.gen(function* () {
      const db = yield* Db;

      const authenticate = Effect.fnUntraced(function* (credential: Redacted.Redacted<string>) {
        const token = Redacted.value(credential);
        if (!Schema.is(DeviceAccessToken.from)(token)) {
          return yield* new InvalidDeviceCredential({});
        }
        const [device] = yield* db
          .select({ id: devices.id })
          .from(devices)
          .where(eq(devices.accessTokenDigest, secretDigest(decodeSecret(token))))
          .pipe(Effect.catch(databaseFailure));
        if (device === undefined) return yield* new InvalidDeviceCredential({});
        return device.id;
      });

      return { authenticate };
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make).pipe(Layer.provide(Db.layer));
}
