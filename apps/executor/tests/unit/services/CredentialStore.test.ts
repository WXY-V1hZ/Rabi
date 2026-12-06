import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Path, PlatformError, Redacted } from "effect";
import { CredentialStore, CredentialStoreError } from "@/cli/services/CredentialStore";
import { ExecutorConfig } from "@/config";

const deviceId = "b2714cfe-b3b0-4b7d-984e-86ec4b7b68e6";
const accessToken = "b".repeat(64);
const credentialPath = "/rabi-test/devices/credential.json";

const makeStore = (fileSystem: Partial<FileSystem.FileSystem> = {}) =>
  CredentialStore.make.pipe(
    Effect.provide(Layer.mergeAll(FileSystem.layerNoop(fileSystem), Path.layer)),
    Effect.provideService(ExecutorConfig, {
      hostname: "test-device",
      serverUrl: new URL("https://rabi.example.test"),
      authRelativeUrl: "device/auth",
      rabiHomeDir: "/rabi-test",
      credentialRelativeFilePath: "devices/credential.json",
    }),
  );

const permissionDenied = (method: string) =>
  Effect.fail(
    PlatformError.systemError({ _tag: "PermissionDenied", module: "FileSystem", method }),
  );

it.effect.each([
  { description: "JSON 损坏", content: "{" },
  { description: "缺少 accessToken", content: JSON.stringify({ deviceId }) },
  { description: "deviceId 无效", content: JSON.stringify({ deviceId: "invalid", accessToken }) },
  {
    description: "accessToken 无效",
    content: JSON.stringify({ deviceId, accessToken: "invalid" }),
  },
])("返回凭据格式错误（$description）", ({ content }) =>
  Effect.gen(function* () {
    const store = yield* makeStore({ readFileString: () => Effect.succeed(content) });

    const error = yield* Effect.flip(store.load);

    expect(error).toBeInstanceOf(CredentialStoreError);
    expect(error).toMatchObject({
      operation: "load",
      path: credentialPath,
      message: "设备凭据格式不正确",
    });
  }),
);

it.effect("读取凭据遇到权限错误时返回读取失败", () =>
  Effect.gen(function* () {
    const store = yield* makeStore({ readFileString: () => permissionDenied("readFileString") });

    const error = yield* Effect.flip(store.load);

    expect(error).toBeInstanceOf(CredentialStoreError);
    expect(error).toMatchObject({ operation: "load", path: credentialPath });
    expect(error.message).toContain("PermissionDenied");
  }),
);

it.effect("保存无效凭据时返回编码失败", () =>
  Effect.gen(function* () {
    const store = yield* makeStore();

    const error = yield* Effect.flip(
      store.save({ deviceId, accessToken: Redacted.make("invalid") }),
    );

    expect(error).toBeInstanceOf(CredentialStoreError);
    expect(error).toMatchObject({
      operation: "save",
      path: credentialPath,
      message: "无法编码设备凭据",
    });
  }),
);

it.effect("清除凭据遇到权限错误时返回清除失败", () =>
  Effect.gen(function* () {
    const store = yield* makeStore({ remove: () => permissionDenied("remove") });

    const error = yield* Effect.flip(store.clear);

    expect(error).toBeInstanceOf(CredentialStoreError);
    expect(error).toMatchObject({ operation: "clear", path: credentialPath });
    expect(error.message).toContain("PermissionDenied");
  }),
);
