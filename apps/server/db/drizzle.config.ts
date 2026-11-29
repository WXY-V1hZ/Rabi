import { defineConfig } from "drizzle-kit";
import { Effect, Redacted } from "effect";
import { DatabaseUrl } from "../src/config.ts";
import { loadServerEnv } from "../src/loadEnv.ts";

loadServerEnv();

const url = Redacted.value(Effect.runSync(DatabaseUrl));

/** 指定 PostgreSQL 表定义、迁移目录及 Drizzle Kit 使用的连接地址。 */
export default defineConfig({
  dialect: "postgresql",
  schema: ["./src/db/schema/auth.ts", "./src/db/schema/executor.ts"],
  out: "./db/migrations",
  dbCredentials: { url },
});
