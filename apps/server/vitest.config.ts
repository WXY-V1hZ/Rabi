import { defineConfig } from "vitest/config";
import { loadServerEnv } from "./src/loadEnv.ts";

loadServerEnv();

/** 为 Server 测试加载包级环境变量并使用 Vitest 默认配置。 */
export default defineConfig({});
