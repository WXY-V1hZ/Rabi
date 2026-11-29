import { betterAuth } from "better-auth";
import { authOptions } from "../src/auth/options.ts";

/** 供 Better Auth CLI 生成认证表定义的实例。 */
export const auth = betterAuth(authOptions);
