import { Clock, Effect, Redacted } from "effect";
import { link, lstat, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { BaseError } from "protocol/errors";

class ExecutorCredentialAlreadySaved extends BaseError<"ExecutorCredentialAlreadySaved"> {
  constructor() {
    super("ExecutorCredentialAlreadySaved", "此 Executor 实例已有本地连接凭据");
  }
}

class ExecutorCredentialSaveFailed extends BaseError<"ExecutorCredentialSaveFailed"> {
  constructor(options: { readonly cause: unknown }) {
    super(
      "ExecutorCredentialSaveFailed",
      "保存 Executor 连接凭据失败",
      options,
    );
  }
}

interface IssuedCredential {
  readonly executorId: string;
  readonly accessToken: Redacted.Redacted<string>;
  readonly expiresIn: number;
}

const hasErrorCode = (cause: unknown, code: string): boolean =>
  typeof cause === "object" &&
  cause !== null &&
  "code" in cause &&
  cause.code === code;

/**
 * 在当前 `Scope` 内准备一次凭据写入，并在作用域关闭时清理临时文件。
 * 发布凭据时保留目标处的任何已有文件，包括等待授权期间写入的文件。
 */
export const prepareCredentialWrite = Effect.fnUntraced(function* (
  identityPath: string,
  serverUrl: URL,
) {
  const credentialPath = `${identityPath}.credentials.json`;
  const directory = dirname(credentialPath);

  const prepare = Effect.gen(function* () {
    const stagingDirectory = yield* Effect.tryPromise({
      try: async () => {
        try {
          await lstat(credentialPath);
          return null;
        } catch (cause) {
          if (!hasErrorCode(cause, "ENOENT")) throw cause;
        }
        await mkdir(directory, { recursive: true, mode: 0o700 });
        return mkdtemp(join(directory, ".credentials-"));
      },
      catch: (cause) => new ExecutorCredentialSaveFailed({ cause }),
    });
    if (stagingDirectory === null) {
      return yield* new ExecutorCredentialAlreadySaved();
    }
    return stagingDirectory;
  });

  const stagingDirectory = yield* Effect.acquireRelease(
    prepare,
    (stagingDirectory) =>
      Effect.tryPromise(() =>
        rm(stagingDirectory, { recursive: true, force: true }),
      ).pipe(Effect.ignore),
  );

  const save = Effect.fnUntraced(function* (credential: IssuedCredential) {
    const receivedAt = yield* Clock.currentTimeMillis;
    yield* Effect.tryPromise({
      try: async () => {
        const stagingPath = join(stagingDirectory, "credential.json");
        const content = JSON.stringify({
          serverUrl: serverUrl.href,
          executorId: credential.executorId,
          accessToken: Redacted.value(credential.accessToken),
          expiresAt: new Date(
            receivedAt + credential.expiresIn * 1000,
          ).toISOString(),
        });
        await writeFile(stagingPath, content, { mode: 0o600, flush: true });
        await link(stagingPath, credentialPath);
      },
      catch: (cause) =>
        hasErrorCode(cause, "EEXIST")
          ? new ExecutorCredentialAlreadySaved()
          : new ExecutorCredentialSaveFailed({ cause }),
    });
  });

  return { save };
});
