import { DateTime, Duration, Effect, Redacted, Schema } from "effect";
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { BaseError } from "protocol/errors";
import { ServerUrlSchema } from "../config.ts";

const CredentialJson = Schema.fromJsonString(
  Schema.Struct({
    serverUrl: Schema.URLFromString.pipe(Schema.decodeTo(ServerUrlSchema)),
    executorId: Schema.NonEmptyString,
    accessToken: Schema.RedactedFromValue(Schema.NonEmptyString),
    expiresAt: Schema.DateTimeUtcFromString,
  }),
);

class ExecutorCredentialReadFailed extends BaseError<"ExecutorCredentialReadFailed"> {
  constructor(cause: unknown) {
    super("ExecutorCredentialReadFailed", "读取 Executor 连接凭据失败", {
      cause,
    });
  }
}

class ExecutorCredentialInvalid extends BaseError<"ExecutorCredentialInvalid"> {
  constructor(cause: unknown) {
    super("ExecutorCredentialInvalid", "Executor 连接凭据格式无效", { cause });
  }
}

class ExecutorCredentialExpired extends BaseError<"ExecutorCredentialExpired"> {
  constructor() {
    super("ExecutorCredentialExpired", "Executor 连接凭据已过期");
  }
}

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

const getCredentialPath = (identityPath: string) =>
  `${identityPath}.credentials.json`;

/**
 * 读取本地连接凭据并校验格式与有效期。文件缺失时返回 `null`，
 * 文件损坏、过期或无法读取时以对应的错误失败。令牌以 `Redacted` 返回。
 */
export const loadExecutorCredential = Effect.fnUntraced(function* (
  identityPath: string,
) {
  const content = yield* Effect.tryPromise({
    try: async () => {
      try {
        return await readFile(getCredentialPath(identityPath), "utf8");
      } catch (cause) {
        if (hasErrorCode(cause, "ENOENT")) return null;
        throw cause;
      }
    },
    catch: (cause) => new ExecutorCredentialReadFailed(cause),
  });
  if (content === null) return null;

  const credential = yield* Schema.decodeEffect(CredentialJson)(content).pipe(
    Effect.mapError((cause) => new ExecutorCredentialInvalid(cause)),
  );
  const now = yield* DateTime.now;
  if (DateTime.isGreaterThanOrEqualTo(now, credential.expiresAt)) {
    return yield* new ExecutorCredentialExpired();
  }
  return credential;
});

/**
 * 在当前 `Scope` 内准备一次凭据写入，并在作用域关闭时清理临时文件。
 * 发布凭据时保留目标处的任何已有文件，包括等待授权期间写入的文件。
 */
export const prepareCredentialWrite = Effect.fnUntraced(function* (
  identityPath: string,
  serverUrl: URL,
) {
  const credentialPath = getCredentialPath(identityPath);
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
    const receivedAt = yield* DateTime.now;
    const content = yield* Schema.encodeEffect(CredentialJson)({
      serverUrl,
      executorId: credential.executorId,
      accessToken: credential.accessToken,
      expiresAt: DateTime.addDuration(
        receivedAt,
        Duration.seconds(credential.expiresIn),
      ),
    }).pipe(
      Effect.mapError((cause) => new ExecutorCredentialSaveFailed({ cause })),
    );
    yield* Effect.tryPromise({
      try: async () => {
        const stagingPath = join(stagingDirectory, "credential.json");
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
