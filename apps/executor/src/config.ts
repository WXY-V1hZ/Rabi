import { Config, Schema } from "effect";
import { homedir } from "node:os";
import { join } from "node:path";

/** 校验 Server 地址。仅本机环回地址允许 HTTP。 */
export const ServerUrlSchema = Schema.URL.check(
  Schema.makeFilter(
    (url: URL) =>
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) ||
      "RABI_SERVER_URL 必须使用 HTTPS，本机环回地址可使用 HTTP",
  ),
);

/** 读取 OAuth 服务地址。远程地址使用 HTTPS，环回地址允许 HTTP。 */
export const ServerUrl = Config.schema(ServerUrlSchema, "RABI_SERVER_URL").pipe(
  Config.withDefault(new URL("http://127.0.0.1:3000")),
);

/** 读取实例身份密钥的路径，本地连接凭据的路径也由此派生。 */
export const ExecutorIdentityPath = Config.schema(
  Schema.NonEmptyString,
  "RABI_EXECUTOR_IDENTITY_PATH",
).pipe(
  Config.withDefault(
    join(homedir(), ".config", "rabi", "executor", "identity-secret"),
  ),
);
