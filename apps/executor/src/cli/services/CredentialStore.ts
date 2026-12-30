import { Context, Effect, FileSystem, Layer, Option, Path, Schema } from "effect";
import { powershell } from "./platform.ts";
import { ExecutorConfig } from "../../config.ts";
import { Match } from "effect";
import { DeviceAccessToken, DeviceId } from "@rabi/contracts";

export class Credential extends Schema.Opaque<Credential, { readonly brand: unique symbol }>()(
  Schema.Struct({
    deviceId: DeviceId,
    accessToken: DeviceAccessToken,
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
      const { credentialFilePath } = yield* ExecutorConfig;

      const load = fs.readFileString(credentialFilePath).pipe(
        Effect.flatMap(Credential.decodeJson),
        Effect.asSome,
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
            path: credentialFilePath,
            message,
          });
        }),
      );

      const save = Effect.fnUntraced(
        function* (credential: Credential) {
          const content = yield* Credential.encodeJson(credential);
          const credDir = path.dirname(credentialFilePath);
          yield* fs.makeDirectory(credDir, { recursive: true, mode: 0o700 });
          const stagingDir = yield* fs.makeTempDirectoryScoped({
            directory: credDir,
            prefix: ".credentials-",
          });
          if (process.platform === "win32") {
            yield* Effect.tryPromise({
              try: () =>
                powershell(
                  `
$acl=Get-Acl -LiteralPath $env:RABI_DIR
$acl.SetAccessRuleProtection($true,$false)
$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User
$rule=New-Object System.Security.AccessControl.FileSystemAccessRule($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
$acl.SetAccessRule($rule)
Set-Acl -LiteralPath $env:RABI_DIR -AclObject $acl
`,
                  { RABI_DIR: stagingDir },
                ),
              catch: () =>
                new CredentialStoreError({
                  operation: "save",
                  path: credentialFilePath,
                  message: "无法设置设备凭据访问权限",
                }),
            });
          }
          const tempFilePath = path.join(stagingDir, "credentials");
          yield* fs.writeFileString(tempFilePath, content, {
            flag: "wx",
            mode: 0o600,
          });
          yield* fs.rename(tempFilePath, credentialFilePath);
        },
        Effect.scoped,
        Effect.mapError(
          (error) =>
            new CredentialStoreError({
              operation: "save",
              path: credentialFilePath,
              message: Match.valueTags(error, {
                PlatformError: (e) => `无法保存设备凭据（${e.reason._tag}）`,
                SchemaError: () => "无法编码设备凭据",
                CredentialStoreError: (e) => e.message,
              }),
            }),
        ),
      );

      const clear = fs.remove(credentialFilePath, { force: true }).pipe(
        Effect.catchTag(
          "PlatformError",
          (error) =>
            new CredentialStoreError({
              operation: "clear",
              path: credentialFilePath,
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
