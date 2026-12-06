import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { PairResponse, TokenResponse } from "@rabi/contracts";
import { ConfigProvider, Effect } from "effect";
import { Command } from "effect/cli";
import { FetchHttpClient } from "effect/http";
import { TestConsole } from "effect/testing";
import { vi } from "vitest";
import { rabi } from "@/cli/index";

vi.mock("open", () => ({ default: vi.fn(async () => {}) }));

it.effect("rabi login 通过 HTTP 完成设备配对，并在再次执行时复用落盘的设备凭据", () =>
  Effect.gen(function* () {
    const home = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(os.tmpdir(), "rabi-login-"))),
      (directory) => Effect.promise(() => rm(directory, { recursive: true, force: true })),
    );
    yield* Effect.acquireRelease(
      Effect.sync(() => vi.spyOn(os, "homedir").mockReturnValue(home)),
      (spy) => Effect.sync(() => spy.mockRestore()),
    );

    const serverUrl = "https://rabi.example.test";
    const credentialRelativeFilePath = "devices/credential.json";
    const credentialPath = join(home, ".rabi", credentialRelativeFilePath);
    const pairing = {
      userCode: "ABCD1234",
      deviceCode: "a".repeat(64),
      expiresInSeconds: 60,
      pollIntervalSeconds: 5,
    } satisfies typeof PairResponse.Encoded;
    const credentials = {
      deviceId: "b2714cfe-b3b0-4b7d-984e-86ec4b7b68e6",
      accessToken: "b".repeat(64),
    };
    const requests: Array<{ method: string; url: string; body: unknown }> = [];
    const fetchPairing: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      requests.push({ method: request.method, url: request.url, body: await request.json() });

      switch (request.url) {
        case `${serverUrl}/api/executor/pair`:
          return Response.json(pairing, { status: 201 });
        case `${serverUrl}/api/executor/token`:
          return Response.json({
            status: "ok",
            ...credentials,
          } satisfies typeof TokenResponse.Encoded);
        default:
          return assert.fail(`Unexpected request to ${request.url}`);
      }
    };
    const config = ConfigProvider.fromUnknown({
      RABI_SERVER_URL: serverUrl,
      RABI_CREDENTIAL_RELATIVE_FILE_PATH: credentialRelativeFilePath,
    });
    const runLogin = Command.runWith(rabi, { version: "0.0.0" })(["login"]).pipe(
      Effect.provide(NodeServices.layer),
      Effect.provideService(ConfigProvider.ConfigProvider, config),
      Effect.provideService(FetchHttpClient.Fetch, fetchPairing),
    );

    yield* runLogin;

    assert.deepEqual(requests, [
      {
        method: "POST",
        url: `${serverUrl}/api/executor/pair`,
        body: { deviceName: os.hostname() },
      },
      {
        method: "POST",
        url: `${serverUrl}/api/executor/token`,
        body: { deviceCode: pairing.deviceCode },
      },
    ]);
    const saved = yield* Effect.promise(() => readFile(credentialPath, "utf8"));
    assert.deepEqual(JSON.parse(saved), credentials);
    const { mode } = yield* Effect.promise(() => stat(credentialPath));
    assert.strictEqual(mode & 0o777, 0o600);

    yield* runLogin;

    assert.lengthOf(requests, 2);
    assert.strictEqual((yield* TestConsole.logLines).at(-1), "已授权");
  }),
);
