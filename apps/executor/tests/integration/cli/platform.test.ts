import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";

it.runIf(process.platform === "linux")(
  "在隔离环境中验证 macOS 与 Windows 用户服务命令",
  async ({ onTestFinished }) => {
    const home = await mkdtemp(join(tmpdir(), "rabi-platform-"));
    onTestFinished(() => rm(home, { recursive: true, force: true }));
    const source = new URL("../../../src/cli/services/platform.ts", import.meta.url);
    const script = join(home, "test.mjs");
    await writeFile(
      script,
      `
    import {configureService,desktopService} from "${source.href}";
    Object.defineProperty(process,"platform",{value:process.env.TEST_PLATFORM});
    await configureService("https://example.test",true);
    for(const op of ["status","stop","restart"]) await desktopService(op);
    await configureService("https://example.test",false);
  `,
    );
    await writeFile(
      join(home, "launchctl"),
      '#!/bin/sh\necho "$@" >> "$HOME/mac"\necho "state = running"\n',
      { mode: 0o700 },
    );
    await writeFile(
      join(home, "powershell.exe"),
      '#!/bin/sh\necho "$4" >> "$HOME/win"\necho active\n',
      { mode: 0o700 },
    );
    for (const platform of ["darwin", "win32"]) {
      await promisify(execFile)(process.execPath, [script], {
        cwd: home,
        env: { HOME: home, USERPROFILE: home, PATH: home, TEST_PLATFORM: platform },
      });
    }
    const mac = await readFile(join(home, "mac"), "utf8");
    for (const op of ["bootstrap", "print", "kill SIGTERM", "kickstart -k", "bootout"])
      expect(mac).toContain(op);
    const commands = (await readFile(join(home, "win"), "utf8"))
      .trim()
      .split("\n")
      .map((s) => Buffer.from(s, "base64").toString("utf16le"));
    expect(commands).toHaveLength(5);
    for (const expected of [
      "-AtLogOn",
      "-RunLevel Limited",
      "-LogonType Interactive",
      "-UserId $id.Name",
    ])
      expect(commands[0]).toContain(expected);
    expect(commands[4]).toContain("Unregister-ScheduledTask");
  },
);
