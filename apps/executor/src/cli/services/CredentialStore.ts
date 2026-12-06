import { Context, Effect, FileSystem, Layer, Option, Path, Schema } from "effect";
import { ExecutorConfig } from "../../config.ts";
import { Match } from "effect";

const CredentialSchema = Schema.fromJsonString(
  Schema.Struct({
    deviceId: Schema.NonEmptyString,
    accessToken: Schema.RedactedFromValue(Schema.NonEmptyString),
  }),
);
type Credential = typeof CredentialSchema.Type;

export class CredentialStoreError extends Schema.TaggedError<CredentialStoreError>()(
  "CredentialStoreError",
  {
    operation: Schema.Literals(["load", "save", "clear"]),
    path: Schema.String,
    message: Schema.String,
  },
) {}

export class CredentialStore extends Context.Service<CredentialStore>()(
  "rabi/executor/CredentialStore",
  {
    make: Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { configDir, credentialRelativeFilePath } = yield* ExecutorConfig;
      const credPath = path.join(configDir, credentialRelativeFilePath);

      const decode = Schema.decodeUnknownEffect(CredentialSchema);
      const encode = Schema.encodeEffect(CredentialSchema);

      const load = fs.readFileString(credPath).pipe(
        Effect.flatMap(decode),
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

      const save = Effect.fn("executor.credential.save")(
        function* (credential: Credential) {
          const content = yield* encode(credential);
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
