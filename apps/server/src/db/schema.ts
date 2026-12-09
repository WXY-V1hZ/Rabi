import { pgTable, timestamp, varchar } from "drizzle-orm/pg-core";

export const devicePairings = pgTable("device_pairings", {
  userCode: varchar("user_code", { length: 8 }).primaryKey(),
  requestedDeviceName: varchar("requested_device_name", { length: 100 }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
});
