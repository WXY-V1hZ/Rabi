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
    initialCredential,
    systemctl = {},
  }: {
    initialCredential?: string;
    systemctl?: false | { showStdout?: string; showExitCode?: number; actionExitCode?: number };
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
    if (initialCredential !== undefined) {
      await mkdir(configDir);
      await writeFile(credentialPath, initialCredential, { mode: 0o600 });
    }
    if (systemctl !== false) {
      await writeFile(
        join(bin, "systemctl"),
        `#!/bin/sh
printf '%s\\n' "$*" >> "$RABI_TEST_SYSTEMCTL_ARGS"
for arg in "$@"; do
  if [ "$arg" = show ]; then
    printf '%s' "$RABI_TEST_SYSTEMCTL_SHOW_STDOUT"
    exit "$RABI_TEST_SYSTEMCTL_SHOW_EXIT_CODE"
  fi
done
exit "$RABI_TEST_SYSTEMCTL_ACTION_EXIT_CODE"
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
        RABI_TEST_SYSTEMCTL_SHOW_STDOUT:
          systemctl !== false
            ? (systemctl.showStdout ?? "LoadState=loaded\nActiveState=inactive\n")
            : "",
        RABI_TEST_SYSTEMCTL_SHOW_EXIT_CODE: String(
          systemctl !== false ? (systemctl.showExitCode ?? 0) : 0,
        ),
        RABI_TEST_SYSTEMCTL_ACTION_EXIT_CODE: String(
          systemctl !== false ? (systemctl.actionExitCode ?? 0) : 0,
        ),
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
      credentialPath,
      savedCredential:
        initialCredential !== undefined ? await readFile(credentialPath, "utf8") : undefined,
    };
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

const actions = [
  { command: "restart", confirmation: "重启完成", action: "重启", missingServiceHint: "安装" },
  { command: "stop", confirmation: "已停止", action: "停止", missingServiceHint: "无需停止" },
] as const;
const serviceStatusCommand = "systemctl --user status rabi-daemon.service";

function expectSystemctlCalls(calls: string[][], ...verbs: ("restart" | "stop" | "show")[]) {
  expect(calls).toHaveLength(verbs.length);
  calls.forEach((args, index) => {
    expect(args).toContain("--user");
    expect(args.filter((arg) => !arg.startsWith("--"))).toEqual([
      verbs[index],
      "rabi-daemon.service",
    ]);
  });
}

it.each(actions)("rabi $command 操作用户服务并保留设备凭据", async ({ command, confirmation }) => {
  const result = await runCli(command, { initialCredential: credential });

  expect(result.code, result.stderr).toBe(0);
  expect(result.stdout).toContain(confirmation);
  expectSystemctlCalls(result.calls, "show", command);
  expect(result.savedCredential).toBe(credential);
});

it.each(actions)(
  "rabi $command 在已安装的服务返回退出码 5 时报告执行失败",
  async ({ command, confirmation, action }) => {
    const result = await runCli(command, { systemctl: { actionExitCode: 5 } });

    expect(result.code).toBe(1);
    expectSystemctlCalls(result.calls, "show", command);
    const output = result.stdout + result.stderr;
    expect(result.stderr).toContain(action);
    expect(result.stderr).toContain(serviceStatusCommand);
    expect(output).not.toContain("DaemonOperationFailed");
    expect(output).not.toContain("本地服务不存在");
    expect(output).not.toContain(confirmation);
  },
);

it.each([
  ...actions,
  { command: "status" as const, confirmation: "本地服务：", missingServiceHint: "安装" },
])(
  "rabi $command 在 LoadState 为 not-found 时报告本地服务不存在",
  async ({ command, confirmation, missingServiceHint }) => {
    const result = await runCli(command, {
      systemctl: { showStdout: "LoadState=not-found\nActiveState=inactive\n" },
    });

    expect(result.code).toBe(1);
    expectSystemctlCalls(result.calls, "show");
    expect(result.stderr).toContain("本地服务不存在");
    expect(result.stderr).toContain(missingServiceHint);
    expect(result.stdout + result.stderr).not.toContain("DaemonNotInstalled");
    expect(result.stdout).not.toContain(confirmation);
  },
);

it.each([
  { paired: true, activeState: "active", loadState: "loaded", credentialLabel: "已保存" },
  { paired: true, activeState: "failed", loadState: "loaded", credentialLabel: "已保存" },
  { paired: false, activeState: "inactive", loadState: "loaded", credentialLabel: "未保存" },
])(
  "rabi status 显示 $activeState/$loadState 和设备凭据状态",
  async ({ paired, activeState, loadState, credentialLabel }) => {
    const result = await runCli("status", {
      initialCredential: paired ? credential : undefined,
      systemctl: { showStdout: `ActiveState=${activeState}\r\nLoadState=${loadState}\r\n` },
    });

    expect(result.code, result.stdout + result.stderr).toBe(0);
    expectSystemctlCalls(result.calls, "show");
    expect(result.stdout).toMatch(new RegExp(`设备凭据[^\n]*${credentialLabel}`));
    expect(result.stdout).toMatch(new RegExp(`本地服务[^\n]*${activeState}[^\n]*${loadState}`));
    expect(result.stdout + result.stderr).not.toContain(accessToken);
  },
);

it.each([
  {
    scenario: "退出码非零",
    systemctl: { showExitCode: 5 },
  },
  { scenario: "缺少 LoadState", systemctl: { showStdout: "ActiveState=inactive\n" } },
  { scenario: "缺少 ActiveState", systemctl: { showStdout: "LoadState=loaded\n" } },
  { scenario: "两个状态属性均缺失", systemctl: { showStdout: "" } },
  { scenario: "systemctl 不可用", systemctl: false },
] as const)("rabi status 报告查询失败 ($scenario)", async ({ systemctl }) => {
  const result = await runCli("status", { systemctl });

  expect(result.code).toBe(1);
  expect(result.stderr).toContain("查询本地服务状态失败");
  expect(result.stderr).toContain(serviceStatusCommand);
  expect(result.stdout + result.stderr).not.toContain("DaemonOperationFailed");
  expect(result.stdout).not.toContain("本地服务");
});

it("rabi status 在凭据文件格式错误时提示检查文件", async () => {
  const result = await runCli("status", { initialCredential: `{"accessToken":"${accessToken}"` });

  expect(result.code).toBe(1);
  expect(result.stderr).toContain("读取设备凭据失败");
  expect(result.stderr).toContain(result.credentialPath);
  expect(result.stdout + result.stderr).not.toContain("CredentialStoreError");
  expect(result.stdout + result.stderr).not.toContain(accessToken);
});
