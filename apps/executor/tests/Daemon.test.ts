import { spawn } from "node:child_process";
import { mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const token = "test-secret-access-token";
const credential = {
  serverUrl: "https://rabi.example.test/",
  executorId: "executor-test",
  accessToken: token,
  expiresAt: "2999-01-01T00:00:00.000Z",
};

test.each([
  {
    name: "有效凭据",
    content: JSON.stringify(credential),
    code: 0,
    output: "已加载 Executor 凭据",
  },
  {
    name: "文件缺失",
    content: null,
    code: 0,
    output: "未找到本地 Executor 连接凭据",
  },
  {
    name: "JSON 损坏",
    content: `{"accessToken":"${token}"`,
    code: 2,
    output: "Executor 连接凭据格式无效",
  },
  {
    name: "凭据指向远程 HTTP 地址",
    content: JSON.stringify({
      ...credential,
      serverUrl: "http://rabi.example.test/",
    }),
    code: 2,
    output: "Executor 连接凭据格式无效",
  },
  {
    name: "凭据过期",
    content: JSON.stringify({
      ...credential,
      expiresAt: "2000-01-01T00:00:00.000Z",
    }),
    code: 2,
    output: "Executor 连接凭据已过期",
  },
])("rabi daemon 检查 $name", async ({ content, code, output }) => {
  const directory = await mkdtemp(join(tmpdir(), "rabi-daemon-"));
  try {
    const identityPath = join(directory, "identity-secret");
    if (content !== null) {
      await writeFile(`${identityPath}.credentials.json`, content, {
        mode: 0o600,
      });
    }

    const outputPath = join(directory, "output");
    const outputFile = await open(outputPath, "w");
    try {
      const exitCode = await new Promise<number | null>((resolve, reject) => {
        const child = spawn(
          process.execPath,
          ["--import", "tsx", "src/index.ts", "daemon"],
          {
            cwd: fileURLToPath(new URL("..", import.meta.url)),
            env: {
              ...process.env,
              RABI_EXECUTOR_IDENTITY_PATH: identityPath,
              RABI_SERVER_URL: "http://invalid.example.test",
            },
            signal: AbortSignal.timeout(4_000),
            stdio: ["ignore", outputFile.fd, outputFile.fd],
          },
        );
        child.once("error", reject);
        child.once("close", resolve);
      });

      const text = await readFile(outputPath, "utf8");
      expect(exitCode).toBe(code);
      expect(text).toContain(output);
      expect(text).not.toContain(token);
    } finally {
      await outputFile.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
