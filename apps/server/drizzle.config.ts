import { defineConfig } from "drizzle-kit";
import { Effect, Redacted } from "effect";
import { databaseUrlConfig } from "./src/config.ts";

const databaseUrl = Effect.runSync(databaseUrlConfig);

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: Redacted.value(databaseUrl) },
});
