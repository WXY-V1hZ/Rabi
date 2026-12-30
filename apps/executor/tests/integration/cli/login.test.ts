import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, open, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PairResponse, TokenResponse } from "@rabi/contracts";
import { assert, expect, it } from "vitest";

const cli = fileURLToPath(new URL("../../../src/index.ts", import.meta.url));
const fixture = fileURLToPath(new URL("./fixtures/pairing.mjs", import.meta.url));
const serverUrl = "https://rabi.example.test";
const pairing = {
  userCode: "ABCD1234",
  deviceCode: "a".repeat(64),
  expiresInSeconds: 60,
  pollIntervalSeconds: 1,
} satisfies typeof PairResponse.Encoded;
const credentials = {
  deviceId: "b2714cfe-b3b0-4b7d-984e-86ec4b7b68e6",
  accessToken: "b".repeat(64),
} satisfies Omit<Extract<typeof TokenResponse.Encoded, { status: "ok" }>, "status">;

async function withLoginFixture(
  test: (fixture: {
    login: (
      legacyCredentialRelativeFilePath?: string,
    ) => Promise<{ code: number | null; stdout: string; stderr: string }>;
    credentialPath: string;
    requestLog: string;
    startLog: string;
  }) => Promise<void>,
  { systemctlExitCode = 0, blockCredentialSave = false } = {},
) {
  const home = await mkdtemp(join(os.tmpdir(), "rabi-login-"));
  try {
    const bin = join(home, "bin");
    const requestLog = join(home, "requests.jsonl");
    const startLog = join(home, "starts.jsonl");
    const credentialPath = join(home, ".rabi", "credential.json");
    const fixturePath = join(home, "pairing.json");
    await writeFile(
      fixturePath,
      JSON.stringify({ serverUrl, pairing, credentials, requestLog, blockCredentialSave }),
    );
    await mkdir(bin);
    await symlink(process.execPath, join(bin, "node"));
    await writeFile(
      join(bin, "systemctl"),
      `#!/usr/bin/env node
const { appendFileSync, readFileSync, writeSync } = require("node:fs");
const args = process.argv.slice(2);
if (args.includes("show")) {
  writeSync(1, "LoadState=loaded\\nActiveState=inactive\\n");
} else {
  const credentials = JSON.parse(readFileSync(process.env.RABI_TEST_CREDENTIAL_PATH, "utf8"));
  appendFileSync(process.env.RABI_TEST_START_LOG, JSON.stringify({ args, credentials }) + "\\n");
  process.exitCode = Number(process.env.RABI_TEST_SYSTEMCTL_EXIT_CODE);
}
`,
      { mode: 0o700 },
    );

    const login = async (legacyCredentialRelativeFilePath?: string) => {
      const stdoutPath = join(home, "stdout");
      const stderrPath = join(home, "stderr");
      await using output = await open(stdoutPath, "w");
      await using errors = await open(stderrPath, "w");
      const child = spawn(process.execPath, ["--import", fixture, cli, "login"], {
        cwd: home,
        stdio: ["ignore", output.fd, errors.fd],
        env: {
          HOME: home,
          XDG_CONFIG_HOME: join(home, ".config"),
          DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(home, "session-bus")}`,
          PATH: bin,
          RABI_SERVER_URL: serverUrl,
          RABI_CREDENTIAL_RELATIVE_FILE_PATH: legacyCredentialRelativeFilePath,
          RABI_TEST_PAIRING_FIXTURE: fixturePath,
          RABI_TEST_CREDENTIAL_PATH: credentialPath,
          RABI_TEST_START_LOG: startLog,
          RABI_TEST_SYSTEMCTL_EXIT_CODE: String(systemctlExitCode),
        },
        timeout: 5_000,
      });
      const [code, signal] = await once(child, "close");
      assert.isNull(signal);
      return {
        code,
        stdout: await readFile(stdoutPath, "utf8"),
        stderr: await readFile(stderrPath, "utf8"),
      };
    };
    await test({ login, credentialPath, requestLog, startLog });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

const readRecords = async (path: string) =>
  (await readFile(path, "utf8"))
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));

it.runIf(process.platform === "linux")(
  "rabi login 在固定路径保存设备凭据并启动 daemon，再次登录复用凭据",
  () =>
    withLoginFixture(async ({ login, credentialPath, requestLog, startLog }) => {
      const { code, stdout, stderr } = await login("devices/credential.json");
      assert.strictEqual(code, 0, stderr);
      assert.isTrue(
        stdout.includes(`${serverUrl}/device/auth?userCode=${pairing.userCode}`),
        "命令输出应包含确认链接",
      );
      for (const secret of [pairing.deviceCode, credentials.accessToken]) {
        assert.isFalse((stdout + stderr).includes(secret), "命令输出不能包含配对或设备秘密");
      }
      const pairingRequests = [
        {
          method: "POST",
          url: `${serverUrl}/api/executor/auth/pair`,
          body: { deviceName: os.hostname() },
        },
        {
          method: "POST",
          url: `${serverUrl}/api/executor/auth/token`,
          body: { deviceCode: pairing.deviceCode },
        },
      ];
      assert.deepEqual(await readRecords(requestLog), pairingRequests);
      const starts = await readRecords(startLog);
      assert.lengthOf(starts, 1);
      const [{ args, credentials: credentialsAtStart }] = starts;
      assert.includeMembers(args, ["--user", "restart", "rabi-daemon.service"]);
      assert.isBelow(args.indexOf("restart"), args.indexOf("rabi-daemon.service"));
      assert.deepEqual(credentialsAtStart, credentials);
      assert.strictEqual((await stat(credentialPath)).mode & 0o777, 0o600);

      const secondRun = await login();

      assert.strictEqual(secondRun.code, 0, secondRun.stderr);
      assert.deepEqual(await readRecords(requestLog), [
        ...pairingRequests,
        {
          method: "GET",
          url: `${serverUrl}/api/executor/auth/check`,
          authorization: `Bearer ${credentials.accessToken}`,
        },
      ]);
      assert.isFalse(
        (secondRun.stdout + secondRun.stderr).includes(credentials.accessToken),
        "再次登录时命令输出不能包含设备凭据",
      );
      assert.lengthOf(await readRecords(startLog), 1);
    }),
  12_000,
);

it.runIf(process.platform === "linux")(
  "rabi login 在 daemon 启动失败后保留设备凭据并提示重试入口",
  () =>
    withLoginFixture(
      async ({ login, credentialPath }) => {
        const { code, stderr } = await login();

        assert.strictEqual(code, 1);
        assert.include(stderr, "rabi restart");
        assert.deepEqual(JSON.parse(await readFile(credentialPath, "utf8")), credentials);
      },
      { systemctlExitCode: 5 },
    ),
  12_000,
);

it.runIf(process.platform === "linux")(
  "rabi login 在设备凭据保存失败后提示重新登录且跳过 daemon 启动",
  () =>
    withLoginFixture(
      async ({ login, startLog }) => {
        const { code, stderr } = await login();

        assert.strictEqual(code, 1);
        assert.include(stderr, "rabi login");
        await expect(stat(startLog)).rejects.toMatchObject({ code: "ENOENT" });
      },
      { blockCredentialSave: true },
    ),
  12_000,
);
