import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";

const envFile = new URL("../.env", import.meta.url);

/** 加载 Server 包根目录的 `.env`，保留已有进程环境变量。 */
export function loadServerEnv(): void {
  if (existsSync(envFile)) loadEnvFile(envFile);
}
