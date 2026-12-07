import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const cli = fileURLToPath(new URL("../../../src/index.ts", import.meta.url));
const accessToken = "b".repeat(64);
const credential = JSON.stringify({
  deviceId: "b2714cfe-b3b0-4b7d-984e-86ec4b7b68e6",
  userId: "2a3eb26a-57c6-43a8-a1e1-d2b9331eed0e",
  accessToken,
});

type DaemonCommand = "restart" | "stop" | "status";

async function runCli(
  command: DaemonCommand,
  {
    paired = false,
    systemctl = {},
  }: {
    paired?: boolean;
    systemctl?: false | { stdout?: string; exitCode?: number };
  } = {},
) {
  const home = await mkdtemp(join(tmpdir(), "rabi-daemon-"));
  try {
    const bin = join(home, "bin");
    const configDir = join(home, ".rabi");
    const credentialPath = join(configDir, "credential.json");
    const argsPath = join(home, "systemctl-args");
    await mkdir(bin);
    await writeFile(argsPath, "");
    if (paired) {
      await mkdir(configDir);
      await writeFile(credentialPath, credential, { mode: 0o600 });
    }
    if (systemctl !== false) {
      await writeFile(
        join(bin, "systemctl"),
        `#!/bin/sh
printf '%s\\n' "$*" >> "$RABI_TEST_SYSTEMCTL_ARGS"
printf '%s' "$RABI_TEST_SYSTEMCTL_STDOUT"
exit "$RABI_TEST_SYSTEMCTL_EXIT_CODE"
`,
        { mode: 0o700 },
      );
    }

    const stdoutPath = join(home, "stdout");
    const stderrPath = join(home, "stderr");
    await using stdoutFile = await open(stdoutPath, "w");
    await using stderrFile = await open(stderrPath, "w");
    const child = spawn(process.execPath, [cli, command], {
      cwd: home,
      env: {
        HOME: home,
        PATH: bin,
        RABI_TEST_SYSTEMCTL_ARGS: argsPath,
        RABI_TEST_SYSTEMCTL_STDOUT: systemctl !== false ? (systemctl.stdout ?? "") : "",
        RABI_TEST_SYSTEMCTL_EXIT_CODE: String(systemctl !== false ? (systemctl.exitCode ?? 0) : 0),
      },
      stdio: ["ignore", stdoutFile.fd, stderrFile.fd],
      timeout: 5_000,
    });
    const [code, signal] = await once(child, "close");
    expect(signal).toBeNull();

    const calls = (await readFile(argsPath, "utf8"))
      .trimEnd()
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(" "));
    return {
      code,
      stdout: await readFile(stdoutPath, "utf8"),
      stderr: await readFile(stderrPath, "utf8"),
      calls,
      savedCredential: paired ? await readFile(credentialPath, "utf8") : undefined,
    };
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

const actions = [
  { command: "restart", confirmation: "重启完成" },
  { command: "stop", confirmation: "已停止" },
] as const;

function expectSystemctlCall(calls: string[][], verb: "restart" | "stop" | "show") {
  expect(calls).toHaveLength(1);
  const [args] = calls;
  expect(args).toContain("--user");
  expect(args.filter((arg) => !arg.startsWith("--"))).toEqual([verb, "rabi-daemon.service"]);
}

it.each(actions)("rabi $command 操作用户服务并保留设备凭据", async ({ command, confirmation }) => {
  const result = await runCli(command, { paired: true });

  expect(result.code, result.stderr).toBe(0);
  expect(result.stdout).toContain(confirmation);
  expectSystemctlCall(result.calls, command);
  expect(result.savedCredential).toBe(credential);
});

it.each(actions)(
  "rabi $command 在 systemctl 失败时以非零退出且不报告成功",
  async ({ command, confirmation }) => {
    const result = await runCli(command, { systemctl: { exitCode: 5 } });

    expect(result.code).toBe(1);
    expectSystemctlCall(result.calls, command);
    expect(result.stdout + result.stderr).not.toContain(confirmation);
  },
);

it.each([
  { paired: true, activeState: "active", loadState: "loaded", credentialLabel: "已保存" },
  { paired: true, activeState: "failed", loadState: "loaded", credentialLabel: "已保存" },
  { paired: false, activeState: "inactive", loadState: "loaded", credentialLabel: "未保存" },
  { paired: false, activeState: "inactive", loadState: "not-found", credentialLabel: "未保存" },
])(
  "rabi status 显示 $activeState/$loadState 和设备凭据状态",
  async ({ paired, activeState, loadState, credentialLabel }) => {
    const result = await runCli("status", {
      paired,
      systemctl: { stdout: `ActiveState=${activeState}\r\nLoadState=${loadState}\r\n` },
    });

    expect(result.code, result.stdout + result.stderr).toBe(0);
    expectSystemctlCall(result.calls, "show");
    expect(result.stdout).toMatch(new RegExp(`设备凭据[^\n]*${credentialLabel}`));
    expect(result.stdout).toMatch(new RegExp(`本地服务[^\n]*${activeState}[^\n]*${loadState}`));
    expect(result.stdout + result.stderr).not.toContain(accessToken);
  },
);

it.each([
  {
    scenario: "退出码非零",
    systemctl: { stdout: "LoadState=loaded\nActiveState=active\n", exitCode: 5 },
  },
  { scenario: "缺少状态属性", systemctl: { stdout: "LoadState=loaded\n" } },
  { scenario: "systemctl 不可用", systemctl: false },
] as const)("rabi status 报告查询失败 ($scenario)", async ({ systemctl }) => {
  const result = await runCli("status", { systemctl });

  expect(result.code).toBe(1);
  expect(result.stdout + result.stderr).toContain("systemctl");
  expect(result.stdout).not.toContain("本地服务");
});
