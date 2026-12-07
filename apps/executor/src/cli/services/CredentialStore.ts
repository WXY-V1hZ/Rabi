import { Context, Effect, FileSystem, Layer, Option, Path, Schema } from "effect";
import { ExecutorConfig } from "../../config.ts";
import { Match } from "effect";
import { DeviceAccessToken, DeviceId, UserId } from "@rabi/contracts";

export class Credential extends Schema.Opaque<Credential, { readonly brand: unique symbol }>()(
  Schema.Struct({
    deviceId: DeviceId,
    accessToken: DeviceAccessToken,
    userId: UserId,
  }),
) {
  private static readonly json = Schema.fromJsonString(this);
  static readonly decodeJson = Schema.decodeEffect(this.json);
  static readonly encodeJson = Schema.encodeEffect(this.json);
}

export class CredentialStoreError extends Schema.TaggedError<
  CredentialStoreError,
  { readonly brand: unique symbol }
>()("CredentialStoreError", {
  operation: Schema.Literals(["load", "save", "clear"]),
  path: Schema.String,
  message: Schema.String,
}) {}

export class CredentialStore extends Context.Service<CredentialStore>()(
  "rabi/executor/CredentialStore",
  {
    make: Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { rabiHomeDir, credentialRelativeFilePath } = yield* ExecutorConfig;
      const credPath = path.join(rabiHomeDir, credentialRelativeFilePath);

      const load = fs.readFileString(credPath).pipe(
        Effect.flatMap(Credential.decodeJson),
        Effect.asSome, // 解码后作为 Option 返回
        // 如果文件不存在则直接返回 none
        Effect.catchReason("PlatformError", "NotFound", () =>
          Effect.succeed(Option.none<Credential>()),
        ),
        Effect.mapError((error) => {
          const message = Match.valueTags(error, {
            PlatformError: (e) => `无法读取设备凭据：${e.reason._tag}`,
            SchemaError: () => "设备凭据格式不正确",
          });
          return new CredentialStoreError({
            operation: "load",
            path: credPath,
            message,
          });
        }),
      );

      const save = Effect.fnUntraced(
        function* (credential: Credential) {
          const content = yield* Credential.encodeJson(credential);
          const credDir = path.dirname(credPath);
          yield* fs.makeDirectory(credDir, { recursive: true, mode: 0o700 });
          // 在临时目录中写入临时文件
          const stagingDir = yield* fs.makeTempDirectoryScoped({
            directory: credDir,
            prefix: ".credentials-",
          });
          const stagingPath = path.join(stagingDir, "credentials");
          yield* fs.writeFileString(stagingPath, content, {
            flag: "wx",
            mode: 0o600,
          });
          // 原子替换为目标文件
          yield* fs.rename(stagingPath, credPath);
        },
        Effect.scoped,
        Effect.mapError(
          (error) =>
            new CredentialStoreError({
              operation: "save",
              path: credPath,
              message: Match.valueTags(error, {
                PlatformError: (e) => `无法保存设备凭据（${e.reason._tag}）`,
                SchemaError: () => "无法编码设备凭据",
              }),
            }),
        ),
      );

      const clear = fs.remove(credPath, { force: true }).pipe(
        Effect.catchTag(
          "PlatformError",
          (error) =>
            new CredentialStoreError({
              operation: "clear",
              path: credPath,
              message: `无法删除设备凭据：${error.reason._tag}`,
            }),
        ),
      );

      return { load, save, clear };
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make).pipe(
    Layer.provide(Layer.mergeAll(ExecutorConfig.layer)),
  );
}
