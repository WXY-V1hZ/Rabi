import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { pushSchema } from "drizzle-kit/api-postgres";
import { drizzle } from "drizzle-orm/postgres";
import { createPool } from "drizzle-orm/postgres/client";
import { assert, vi } from "vitest";
import * as schema from "../../src/db/schema.ts";

const serverFixture = fileURLToPath(new URL("../integration/fixtures/server.ts", import.meta.url));
const authPath = "/api/user/auth";

export async function openTestServer(
  onCleanup: (cleanup: () => Promise<void>) => void,
  { githubConfigured = true, getWebOrigin = async (target: string) => target } = {},
) {
  const dbUrl = new URL(
    process.env.RABI_TEST_DATABASE_URL ?? "postgres://rabi:rabi_dev@127.0.0.1:5432/rabi",
  );
  const admin = createPool(dbUrl.href);
  onCleanup(() => admin.end());

  const database = `rabi_test_${randomBytes(8).toString("hex")}`;
  await admin.execute(`create database "${database}"`);
  onCleanup(async () => {
    await admin.execute(`drop database "${database}"`);
  });
  dbUrl.pathname = `/${database}`;

  const db = createPool(dbUrl.href);
  onCleanup(() => db.end());
  const { apply } = await pushSchema(schema, drizzle({ client: db }));
  await apply();

  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const address = socket.address();
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  assert.ok(address !== null && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const env = {
    ...process.env,
    RABI_GITHUB_CLIENT_ID: githubConfigured ? "test-client" : undefined,
    RABI_GITHUB_CLIENT_SECRET: githubConfigured ? "test-secret" : undefined,
  };
  const publicOrigin = await getWebOrigin(origin);
  const child = spawn(process.execPath, [serverFixture, origin, publicOrigin], { env });
  child.stdin.end(dbUrl.href);
  const closed = once(child, "close");
  onCleanup(async () => {
    child.kill();
    await closed;
  });
  let logs = "";
  child.stdout.on("data", (chunk: Buffer) => {
    logs += chunk.toString();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    logs += chunk.toString();
  });

  const request = (path: string, init?: RequestInit) =>
    fetch(`${origin}${path}`, { redirect: "manual", ...init });
  try {
    await vi.waitFor(
      async () => {
        const response = await request(`${authPath}/account`);
        assert.equal(response.status, 401);
      },
      { timeout: 5_000 },
    );
  } catch (cause) {
    throw new Error(`Server did not start for the integration tests\n${logs}`, { cause });
  }

  return { origin, request, db, publicOrigin, hasLog: (message: string) => logs.includes(message) };
}
