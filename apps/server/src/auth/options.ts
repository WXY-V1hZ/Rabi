import type { BetterAuthOptions } from "better-auth";

/** 定义运行时和数据库工具共用的 Better Auth 邮箱密码认证选项。 */
export const authOptions = {
  emailAndPassword: { enabled: true },
} satisfies BetterAuthOptions;
