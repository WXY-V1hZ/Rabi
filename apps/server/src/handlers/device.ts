import { PairingUnavailable, RabiApi } from "@rabi/contracts";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { Db } from "../db/index.ts";
import { devicePairings } from "../db/schema.ts";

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
            gt(devicePairings.expiresAt, sql`now()`),
          ),
        )
        .pipe(Effect.orDie);

      if (pairing === undefined) return yield* new PairingUnavailable({});
      return pairing;
    }),
    approve: () => Effect.succeed(HttpServerResponse.empty({ status: 501 })),
  }),
);
