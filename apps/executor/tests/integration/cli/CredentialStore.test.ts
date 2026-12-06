import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { expect, it } from "@effect/vitest";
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
} from "effect";
import { CredentialStore, CredentialStoreError } from "@/cli/services/CredentialStore";
import { ExecutorConfig } from "@/config";

const deviceId = "b2714cfe-b3b0-4b7d-984e-86ec4b7b68e6";
const currentToken = "a".repeat(64);
const nextToken = "b".repeat(64);
const currentCredentials = { deviceId, accessToken: Redacted.make(currentToken) };
const nextCredentials = { deviceId, accessToken: Redacted.make(nextToken) };
const currentJson = JSON.stringify({ deviceId, accessToken: currentToken });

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

  return { fs, directory, credentialPath, makeStore, seedCredentials };
});

it.layer(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))("设备凭据文件", (it) => {
  it.effect("凭据文件及其父目录缺失时读取为空，并允许重复清除", () =>
    Effect.gen(function* () {
      const { fs, directory, makeStore } = yield* setup;
      const store = yield* makeStore;

      expect(yield* store.load).toEqual(Option.none());
      yield* store.clear;
      yield* store.clear;

      expect(yield* fs.exists(directory)).toBe(false);
    }),
  );

  it.effect("读取已有凭据并替换为权限收紧的完整 JSON 文件", () =>
    Effect.gen(function* () {
      const { fs, directory, credentialPath, makeStore, seedCredentials } = yield* setup;
      yield* seedCredentials;
      const store = yield* makeStore;
      expect(yield* store.load).toEqual(Option.some(currentCredentials));

      yield* store.save(nextCredentials);

      const saved = yield* fs.readFileString(credentialPath);
      expect(JSON.parse(saved)).toEqual({ deviceId, accessToken: nextToken });
      expect((yield* fs.stat(credentialPath)).mode & 0o777).toBe(0o600);
      expect(yield* fs.readDirectory(directory)).toEqual(["credential.json"]);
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

  it.effect("替换失败会保留旧凭据并清理暂存文件，之后可以重试保存", () =>
    Effect.gen(function* () {
      const { fs, directory, credentialPath, makeStore, seedCredentials } = yield* setup;
      yield* seedCredentials;
      const blockedStore = yield* makeStore.pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          rename: (_, destination) =>
            Effect.fail(
              PlatformError.systemError({
                _tag: "PermissionDenied",
                module: "FileSystem",
                method: "rename",
                pathOrDescriptor: destination,
              }),
            ),
        }),
      );

      const error = yield* Effect.flip(blockedStore.save(nextCredentials));

      expect(error).toBeInstanceOf(CredentialStoreError);
      expect(error).toMatchObject({ operation: "save", path: credentialPath });
      expect(error.message).toContain("PermissionDenied");
      expect(yield* fs.readFileString(credentialPath)).toBe(currentJson);
      expect(yield* fs.readDirectory(directory)).toEqual(["credential.json"]);

      const store = yield* makeStore;
      yield* store.save(nextCredentials);
      expect(yield* store.load).toEqual(Option.some(nextCredentials));
    }),
  );

  it.effect("保存中断时读者仍可读取旧凭据，暂存文件会清理", () =>
    Effect.gen(function* () {
      const { fs, directory, makeStore, seedCredentials } = yield* setup;
      yield* seedCredentials;
      const readyToReplace = yield* Deferred.make<void>();
      const slowStore = yield* makeStore.pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          rename: () =>
            Deferred.succeed(readyToReplace, undefined).pipe(Effect.andThen(Effect.never)),
        }),
      );
      const reader = yield* makeStore;
      const saving = yield* Effect.forkChild(slowStore.save(nextCredentials));

      yield* Deferred.await(readyToReplace);
      expect(yield* reader.load).toEqual(Option.some(currentCredentials));
      yield* Fiber.interrupt(saving);

      const exit = yield* Fiber.await(saving);
      expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
      expect(yield* reader.load).toEqual(Option.some(currentCredentials));
      expect(yield* fs.readDirectory(directory)).toEqual(["credential.json"]);
    }),
  );
});
