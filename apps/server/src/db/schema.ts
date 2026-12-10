import type { DeviceId, UserId } from "@rabi/contracts";
import { sql } from "drizzle-orm";
import { bytea, check, index, pgTable, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

export const devicePairings = pgTable(
  "device_pairings",
  {
    userCode: varchar("user_code", { length: 8 }).primaryKey(),
    deviceCodeDigest: bytea("device_code_digest").unique(),
    deviceName: varchar("device_name", { length: 100 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    approvedUserId: uuid("approved_user_id").$type<typeof UserId.Type>(),
  },
  (table) => [
    check("device_pairings_user_code_format", sql`${table.userCode} COLLATE "C" ~ '^[A-Z0-9]{8}$'`),
    check("device_pairings_device_name_not_empty", sql`char_length(${table.deviceName}) > 0`),
    check(
      "device_pairings_device_code_digest_length",
      sql`${table.deviceCodeDigest} IS NULL OR octet_length(${table.deviceCodeDigest}) = 32`,
    ),
    check(
      "device_pairings_redemption_requires_approval",
      sql`${table.deviceCodeDigest} IS NOT NULL OR ${table.approvedUserId} IS NOT NULL`,
    ),
    index("device_pairings_expires_at_idx").on(table.expiresAt),
  ],
);

export const devices = pgTable(
  "devices",
  {
    id: uuid("id").$type<typeof DeviceId.Type>().primaryKey(),
    userId: uuid("user_id").$type<typeof UserId.Type>().notNull(),
    name: varchar("name", { length: 100 }).notNull(),
    registeredAt: timestamp("registered_at", { withTimezone: true }).notNull(),
    accessTokenDigest: bytea("access_token_digest").notNull().unique(),
  },
  (table) => [
    check("devices_name_not_empty", sql`char_length(${table.name}) > 0`),
    check("devices_access_token_digest_length", sql`octet_length(${table.accessTokenDigest}) = 32`),
  ],
);
