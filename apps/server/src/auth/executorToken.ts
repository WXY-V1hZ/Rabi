import { createHash } from "node:crypto";

/** 计算用于 Executor 凭据签发和认证的令牌摘要。 */
export const digestExecutorAccessToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");
