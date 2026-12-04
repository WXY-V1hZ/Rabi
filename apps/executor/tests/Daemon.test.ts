import { NodeWS } from "@effect/platform-node";
import { Schema } from "effect";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ExecutorHeartbeat,
  executorConnectionPath,
  executorConnectionReplaced,
  executorIdHeader,
} from "protocol";
import { expect, test } from "vitest";

const token = "test-secret-access-token";
const credential = {
  serverUrl: "https://rabi.example.test/",
  executorId: "60ac6bfe-47b7-4a74-9659-b9d7bb057706",
  accessToken: token,
  expiresAt: "2999-01-01T00:00:00.000Z",
};

test.each([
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
  const result = await runDaemon(content);
  expect(result.exitCode).toBe(code);
  expect(result.text).toContain(output);
  expect(result.text).not.toContain(token);
});

async function runDaemon(content: string | null) {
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
            signal: AbortSignal.timeout(6_000),
            stdio: ["ignore", outputFile.fd, outputFile.fd],
          },
        );
        child.once("error", reject);
        child.once("close", resolve);
      });

      return { exitCode, text: await readFile(outputPath, "utf8") };
    } finally {
      await outputFile.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test(
  "daemon 使用凭据上线、回应心跳、退避重连，接管后退出",
  { timeout: 10_000 },
  async () => {
    const server = new NodeWS.WebSocketServer({ host: "127.0.0.1", port: 0 });
    try {
      await once(server, "listening");
      const address = server.address();
      if (address === null || typeof address === "string")
        throw new Error("需要 TCP 测试地址");

      const encode = Schema.encodeSync(ExecutorHeartbeat);
      const pongs: string[] = [];
      const connections: {
        path?: string;
        id: unknown;
        authorized: boolean;
        time: number;
      }[] = [];
      server.on("connection", (socket, request) => {
        const attempt = connections.length;
        connections.push({
          path: request.url,
          id: request.headers[executorIdHeader],
          authorized: request.headers.authorization === `Bearer ${token}`,
          time: performance.now(),
        });
        socket.once("message", (data) => {
          pongs.push(data.toString());
          if (attempt === 0) socket.terminate();
          else socket.close(executorConnectionReplaced);
        });
        socket.send(encode({ type: "ping", sequence: attempt }));
      });

      const result = await runDaemon(
        JSON.stringify({
          ...credential,
          serverUrl: `http://127.0.0.1:${address.port}`,
        }),
      );
      expect(result.exitCode).toBe(0);
      expect(result.text).toContain("Executor 已连接 Server");
      expect(result.text).toContain("Executor 连接已被新连接接管");
      expect(result.text).not.toContain(token);
      expect(
        connections.map(({ path, id, authorized }) => ({
          path,
          id,
          authorized,
        })),
      ).toEqual(
        Array.from({ length: 2 }, () => ({
          path: executorConnectionPath,
          id: credential.executorId,
          authorized: true,
        })),
      );
      expect(connections[1].time - connections[0].time).toBeGreaterThanOrEqual(
        900,
      );
      expect(pongs).toEqual(
        [0, 1].map((sequence) => encode({ type: "pong", sequence })),
      );
    } finally {
      for (const socket of server.clients) socket.terminate();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);

test(
  "Server 拒绝凭据后 daemon 提示重新授权并退出",
  { timeout: 10_000 },
  async () => {
    let attempts = 0;
    const server = new NodeWS.WebSocketServer({
      host: "127.0.0.1",
      port: 0,
      verifyClient: (
        _request: Parameters<NodeWS.VerifyClientCallbackAsync>[0],
        done: Parameters<NodeWS.VerifyClientCallbackAsync>[1],
      ) => {
        attempts += 1;
        done(false, 401);
      },
    });
    try {
      await once(server, "listening");
      const address = server.address();
      if (address === null || typeof address === "string")
        throw new Error("需要 TCP 测试地址");
      const result = await runDaemon(
        JSON.stringify({
          ...credential,
          serverUrl: `http://127.0.0.1:${address.port}`,
        }),
      );
      expect(result.exitCode).toBe(2);
      expect(result.text).toContain("请重新运行 rabi login");
      expect(result.text).not.toContain(token);
      expect(attempts).toBe(1);
    } finally {
      for (const socket of server.clients) socket.terminate();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);
