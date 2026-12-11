import type { DeviceId, UserId } from "@rabi/contracts";
import { sql } from "drizzle-orm";
import {
  bytea,
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

// 领域实体
export const users = pgTable("users", {
  id: uuid("id").$type<typeof UserId.Type>().primaryKey(),
});

export const devices = pgTable(
  "devices",
  {
    id: uuid("id").$type<typeof DeviceId.Type>().primaryKey(),
    userId: uuid("user_id")
      .$type<typeof UserId.Type>()
      .notNull()
      .references(() => users.id, { onDelete: "no action" }),
    name: varchar("name", { length: 100 }).notNull(),
    registeredAt: timestamp("registered_at", { withTimezone: true }).notNull(),
    accessTokenDigest: bytea("access_token_digest").notNull().unique(),
  },
  (table) => [
    check("devices_name_not_empty", sql`char_length(${table.name}) > 0`),
    check("devices_access_token_digest_length", sql`octet_length(${table.accessTokenDigest}) = 32`),
  ],
);

// Web 认证
export const oauthIdentities = pgTable(
  "oauth_identities",
  {
    provider: text("provider").notNull(),
    providerUserId: text("provider_user_id").notNull(),
    userId: uuid("user_id")
      .$type<typeof UserId.Type>()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    providerUsername: text("provider_username").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.provider, table.providerUserId] }),
    index("oauth_identities_user_id_idx").on(table.userId),
  ],
);

export const webSessions = pgTable(
  "web_sessions",
  {
    tokenDigest: bytea("token_digest").primaryKey(),
    userId: uuid("user_id")
      .$type<typeof UserId.Type>()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    check("web_sessions_token_digest_length", sql`octet_length(${table.tokenDigest}) = 32`),
    index("web_sessions_user_id_idx").on(table.userId),
    index("web_sessions_expires_at_idx").on(table.expiresAt),
  ],
);

export const oauthLoginAttempts = pgTable(
  "oauth_login_attempts",
  {
    state: text("state").primaryKey(),
    provider: text("provider").notNull(),
    browserNonceDigest: bytea("browser_nonce_digest").notNull(),
    codeVerifier: varchar("code_verifier", { length: 128 }).notNull(),
    pairingUserCode: varchar("pairing_user_code", { length: 8 }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    check(
      "oauth_login_attempts_browser_nonce_digest_length",
      sql`octet_length(${table.browserNonceDigest}) = 32`,
    ),
    check(
      "oauth_login_attempts_code_verifier_format",
      sql`${table.codeVerifier} COLLATE "C" ~ '^[A-Za-z0-9._~-]{43,128}$'`,
    ),
    check(
      "oauth_login_attempts_pairing_user_code_format",
      sql`${table.pairingUserCode} IS NULL OR ${table.pairingUserCode} COLLATE "C" ~ '^[A-Z0-9]{8}$'`,
    ),
    index("oauth_login_attempts_expires_at_idx").on(table.expiresAt),
  ],
);

// 设备配对
export const devicePairings = pgTable(
  "device_pairings",
  {
    userCode: varchar("user_code", { length: 8 }).primaryKey(),
    deviceCodeDigest: bytea("device_code_digest").unique(),
    deviceName: varchar("device_name", { length: 100 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    approvedUserId: uuid("approved_user_id")
      .$type<typeof UserId.Type>()
      .references(() => users.id, { onDelete: "no action" }),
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
