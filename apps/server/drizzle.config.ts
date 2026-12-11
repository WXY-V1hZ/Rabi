import { defineConfig } from "drizzle-kit";
import { Redacted } from "effect";
import { databaseUrl } from "./src/config.ts";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: Redacted.value(databaseUrl) },
});
