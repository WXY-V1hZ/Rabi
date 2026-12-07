import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { expect, it } from "@effect/vitest";
import { assertEquals } from "@effect/vitest/utils";
import { DeviceAccessToken } from "@rabi/contracts";
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  PlatformError,
  Redacted,
  Schema,
  Sink,
} from "effect";
import { Credential, CredentialStore, CredentialStoreError } from "@/cli/services/CredentialStore";
import { ExecutorConfig } from "@/config";

const deviceId = "b2714cfe-b3b0-4b7d-984e-86ec4b7b68e6";
const userId = "2a3eb26a-57c6-43a8-a1e1-d2b9331eed0e";
const currentToken = "a".repeat(64);
const nextToken = "b".repeat(64);
const currentCredentialData = { deviceId, userId, accessToken: currentToken };
const nextCredentialData = { ...currentCredentialData, accessToken: nextToken };
const decodeCredential = Schema.decodeUnknownSync(Credential);
const currentCredentials = decodeCredential(currentCredentialData);
const nextCredentials = decodeCredential(nextCredentialData);
const currentJson = JSON.stringify(currentCredentialData);

const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "rabi-credentials-" });
  const directory = path.join(root, "devices");
  const credentialPath = path.join(directory, "credential.json");
  const makeStore = CredentialStore.make.pipe(
    Effect.provideService(ExecutorConfig, {
      hostname: "test-device",
      authRelativeUrl: "device/auth",
      serverUrl: new URL("https://rabi.example.test"),
      rabiHomeDir: root,
      credentialRelativeFilePath: path.join("devices", "credential.json"),
    }),
  );
  const seedCredentials = Effect.gen(function* () {
    yield* fs.makeDirectory(directory);
    yield* fs.writeFileString(credentialPath, currentJson, { mode: 0o644 });
  });

  const checkNoStagedCredentials = Effect.gen(function* () {
    for (const entry of yield* fs.readDirectory(root, { recursive: true })) {
      const file = path.join(root, entry);
      if (file === credentialPath || (yield* fs.stat(file)).type !== "File") continue;
      const contents = yield* fs.readFileString(file);
      expect(contents.includes(currentToken) || contents.includes(nextToken)).toBe(false);
    }
  });

  return { fs, directory, credentialPath, makeStore, seedCredentials, checkNoStagedCredentials };
});

function withWriteCheckpoint(
  fs: FileSystem.FileSystem,
  checkpoint: Effect.Effect<void, PlatformError.PlatformError>,
): FileSystem.FileSystem {
  return {
    ...fs,
    writeFile: (...args) => fs.writeFile(...args).pipe(Effect.tap(() => checkpoint)),
    writeFileString: (...args) => fs.writeFileString(...args).pipe(Effect.tap(() => checkpoint)),
    sink: (...args) => fs.sink(...args).pipe(Sink.mapEffect(() => checkpoint)),
    open: (...args) =>
      fs.open(...args).pipe(
        Effect.map((file) => ({
          ...file,
          write: (buffer) => file.write(buffer).pipe(Effect.tap(() => checkpoint)),
          writeAll: (buffer) => file.writeAll(buffer).pipe(Effect.tap(() => checkpoint)),
        })),
      ),
  };
}

it.layer(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))("设备凭据文件", (it) => {
  it.effect("凭据文件及其父目录缺失时读取为空，并允许重复清除", () =>
    Effect.gen(function* () {
      const { makeStore } = yield* setup;
      const store = yield* makeStore;

      expect(yield* store.load).toEqual(Option.none());
      yield* store.clear;
      yield* store.clear;

      expect(yield* store.load).toEqual(Option.none());
    }),
  );

  it.effect.each([
    { description: "JSON 损坏", content: "{" },
    { description: "缺少 accessToken", content: JSON.stringify({ deviceId, userId }) },
    {
      description: "缺少 userId",
      content: JSON.stringify({ deviceId, accessToken: currentToken }),
    },
    {
      description: "deviceId 无效",
      content: JSON.stringify({ ...currentCredentialData, deviceId: "invalid" }),
    },
    {
      description: "accessToken 无效",
      content: JSON.stringify({ ...currentCredentialData, accessToken: "invalid" }),
    },
    {
      description: "userId 无效",
      content: JSON.stringify({ ...currentCredentialData, userId: "invalid" }),
    },
  ])("拒绝无效的凭据文件（$description）", ({ content }) =>
    Effect.gen(function* () {
      const { fs, directory, credentialPath, makeStore } = yield* setup;
      yield* fs.makeDirectory(directory);
      yield* fs.writeFileString(credentialPath, content);
      const store = yield* makeStore;

      const error = yield* Effect.flip(store.load);

      expect(error).toBeInstanceOf(CredentialStoreError);
      expect(error).toMatchObject({ operation: "load", path: credentialPath });
    }),
  );

  it.effect("保存无效凭据时拒绝替换有效凭据", () =>
    Effect.gen(function* () {
      const { credentialPath, makeStore, seedCredentials } = yield* setup;
      yield* seedCredentials;
      const store = yield* makeStore;
      const invalidToken = DeviceAccessToken.from.make("invalid", { disableChecks: true });
      const invalidCredentials = Credential.make(
        {
          deviceId: currentCredentials.deviceId,
          userId: currentCredentials.userId,
          accessToken: Redacted.make(invalidToken),
        },
        { disableChecks: true },
      );

      const error = yield* Effect.flip(store.save(invalidCredentials));

      expect(error).toBeInstanceOf(CredentialStoreError);
      expect(error).toMatchObject({ operation: "save", path: credentialPath });
      assertEquals(yield* store.load, Option.some(currentCredentials));
    }),
  );

  it.effect("读取已有凭据并替换为权限收紧的完整 JSON 文件", () =>
    Effect.gen(function* () {
      const { fs, credentialPath, makeStore, seedCredentials, checkNoStagedCredentials } =
        yield* setup;
      yield* seedCredentials;
      const store = yield* makeStore;
      assertEquals(yield* store.load, Option.some(currentCredentials));

      yield* store.save(nextCredentials);

      const saved = yield* fs.readFileString(credentialPath);
      expect(JSON.parse(saved)).toStrictEqual(nextCredentialData);
      expect((yield* fs.stat(credentialPath)).mode & 0o777).toBe(0o600);
      yield* checkNoStagedCredentials;
    }),
  );

  it.effect("清除已有凭据后，文件消失且读取为空", () =>
    Effect.gen(function* () {
      const { fs, credentialPath, makeStore, seedCredentials } = yield* setup;
      yield* seedCredentials;
      const store = yield* makeStore;

      yield* store.clear;

      expect(yield* fs.exists(credentialPath)).toBe(false);
      expect(yield* store.load).toEqual(Option.none());
    }),
  );

  it.effect("凭据路径被目录占用时报告读取和清除失败", () =>
    Effect.gen(function* () {
      const { fs, credentialPath, makeStore } = yield* setup;
      const path = yield* Path.Path;
      const unrelatedFile = path.join(credentialPath, "keep");
      yield* fs.makeDirectory(credentialPath, { recursive: true });
      yield* fs.writeFileString(unrelatedFile, "unrelated file");
      const store = yield* makeStore;

      const loadError = yield* Effect.flip(store.load);
      const clearError = yield* Effect.flip(store.clear);

      expect(loadError).toBeInstanceOf(CredentialStoreError);
      expect(loadError).toMatchObject({ operation: "load", path: credentialPath });
      expect(clearError).toBeInstanceOf(CredentialStoreError);
      expect(clearError).toMatchObject({ operation: "clear", path: credentialPath });
      expect(yield* fs.readFileString(unrelatedFile)).toBe("unrelated file");
    }),
  );

  it.effect("写入失败后仍能读取旧凭据，清除暂存秘密并允许重试", () =>
    Effect.gen(function* () {
      const { fs, credentialPath, makeStore, seedCredentials, checkNoStagedCredentials } =
        yield* setup;
      yield* seedCredentials;
      const writeFailure = PlatformError.systemError({
        _tag: "PermissionDenied",
        module: "FileSystem",
        method: "write",
      });
      const blockedStore = yield* makeStore.pipe(
        Effect.provideService(
          FileSystem.FileSystem,
          withWriteCheckpoint(fs, Effect.fail(writeFailure)),
        ),
      );

      const error = yield* Effect.flip(blockedStore.save(nextCredentials));

      expect(error).toBeInstanceOf(CredentialStoreError);
      expect(error).toMatchObject({ operation: "save", path: credentialPath });
      const store = yield* makeStore;
      assertEquals(yield* store.load, Option.some(currentCredentials));
      yield* checkNoStagedCredentials;

      yield* store.save(nextCredentials);
      assertEquals(yield* store.load, Option.some(nextCredentials));
    }),
  );

  it.effect("保存中断时读者仍可读取旧凭据，暂存文件会清理", () =>
    Effect.gen(function* () {
      const { fs, makeStore, seedCredentials, checkNoStagedCredentials } = yield* setup;
      yield* seedCredentials;
      const bytesWritten = yield* Deferred.make<void>();
      const slowStore = yield* makeStore.pipe(
        Effect.provideService(
          FileSystem.FileSystem,
          withWriteCheckpoint(
            fs,
            Deferred.succeed(bytesWritten, undefined).pipe(Effect.andThen(Effect.never)),
          ),
        ),
      );
      const reader = yield* makeStore;
      const saving = yield* Effect.forkChild(slowStore.save(nextCredentials));

      const writePending = yield* Effect.raceFirst(
        Deferred.await(bytesWritten).pipe(Effect.as(true)),
        Fiber.join(saving).pipe(Effect.as(false)),
      );
      expect(writePending).toBe(true);
      assertEquals(yield* reader.load, Option.some(currentCredentials));
      yield* Fiber.interrupt(saving);

      const exit = yield* Fiber.await(saving);
      expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
      assertEquals(yield* reader.load, Option.some(currentCredentials));
      yield* checkNoStagedCredentials;
    }),
  );
});
