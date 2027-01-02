import { execFile } from "node:child_process";
import { access, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";

const exec = promisify(execFile);
const unit = "rabi-daemon.service";
const label = "app.rabi.daemon";
const entry = () => resolve(process.argv[1]!);
const run = async (command: string, args: string[]) =>
  (await exec(command, args, { timeout: 15000, windowsHide: true })).stdout.trim();

async function writeConfig(path: string, contents: string) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temp = path + "." + randomUUID();
  await writeFile(temp, contents, { flag: "wx", mode: 0o600 });
  try {
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

const quote = (value: string) => JSON.stringify(value.replaceAll("%", "%%"));
export function systemdUnit(node: string, cli: string, serverUrl: string) {
  return `[Unit]
Description=Rabi Executor

[Service]
Type=simple
Environment=${quote("RABI_SERVER_URL=" + serverUrl)}
ExecStart=${quote(":" + node)} ${quote(cli)} daemon

[Install]
WantedBy=default.target
`;
}

function xml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function launchAgent(node: string, cli: string, serverUrl: string) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(cli)}</string><string>daemon</string></array>
<key>EnvironmentVariables</key><dict><key>RABI_SERVER_URL</key><string>${xml(serverUrl)}</string></dict>
<key>RunAtLoad</key><true/>
</dict></plist>
`;
}

const macFile = () => join(homedir(), "Library", "LaunchAgents", label + ".plist");
const macDomain = () => "gui/" + process.getuid!();
const macService = () => macDomain() + "/" + label;
const winEnv = () => join(homedir(), ".rabi", "daemon.env");

export async function powershell(script: string, env: Record<string, string> = {}) {
  const command = Buffer.from("$ErrorActionPreference='Stop'; " + script, "utf16le").toString(
    "base64",
  );
  const { stdout } = await exec(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", command],
    { env: { ...process.env, ...env }, windowsHide: true, timeout: 30000 },
  );
  return stdout.trim();
}

const taskIdentity = `
$id=[System.Security.Principal.WindowsIdentity]::GetCurrent()
$name='Rabi-'+$id.User.Value
`;

export const registerTask =
  taskIdentity +
  `
$action=New-ScheduledTaskAction -Execute $env:RABI_NODE -Argument ('"--env-file='+$env:RABI_ENV+'" "'+$env:RABI_CLI+'" daemon')
$trigger=New-ScheduledTaskTrigger -AtLogOn -User $id.Name
$principal=New-ScheduledTaskPrincipal -UserId $id.Name -LogonType Interactive -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $name
`;

export async function configureService(serverUrl: string, install: boolean) {
  if (process.platform === "linux") {
    const path = join(
      process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
      "systemd",
      "user",
      unit,
    );
    if (install) {
      await writeConfig(path, systemdUnit(process.execPath, entry(), serverUrl));
      await run("systemctl", ["--user", "daemon-reload"]);
      await run("systemctl", ["--user", "enable", unit]);
      await run("systemctl", ["--user", "restart", unit]);
    } else {
      await run("systemctl", ["--user", "disable", "--now", unit]);
      await rm(path, { force: true });
      await run("systemctl", ["--user", "daemon-reload"]);
    }
    return;
  }
  if (process.platform === "darwin") {
    if ((await desktopService("status")) !== undefined)
      await run("launchctl", ["bootout", macService()]);
    if (install) {
      await writeConfig(macFile(), launchAgent(process.execPath, entry(), serverUrl));
      await run("launchctl", ["bootstrap", macDomain(), macFile()]);
    } else await rm(macFile(), { force: true });
    return;
  }
  if (process.platform !== "win32") throw new Error("不支持此操作系统");
  if (install) {
    await writeConfig(winEnv(), "RABI_SERVER_URL=" + serverUrl + "\n");
    await powershell(registerTask, {
      RABI_NODE: process.execPath,
      RABI_CLI: entry(),
      RABI_ENV: winEnv(),
    });
  } else {
    await powershell(
      taskIdentity +
        "Stop-ScheduledTask -TaskName $name; Unregister-ScheduledTask -TaskName $name -Confirm:$false",
    );
    await rm(winEnv(), { force: true });
  }
}

export async function desktopService(action: "status" | "restart" | "stop") {
  if (process.platform === "darwin") {
    try {
      await access(macFile());
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
      throw error;
    }
    const service = macService();
    const output = await run("launchctl", ["print", service]).catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === 113) return undefined;
      throw error;
    });
    if (output === undefined) return;
    const active = output.includes("state = running");
    if (action === "restart") await run("launchctl", ["kickstart", "-k", service]);
    if (action === "stop" && active) await run("launchctl", ["kill", "SIGTERM", service]);
    return { loadState: "loaded", activeState: active ? "active" : "inactive" };
  }
  if (process.platform !== "win32") throw new Error("不支持此操作系统");
  const result = await powershell(
    taskIdentity +
      `
$task=Get-ScheduledTask -TaskPath '\\' | Where-Object TaskName -eq $name
if(!$task){return}
if($env:RABI_ACTION -ne 'status'){
  if($task.State -eq 'Running'){Stop-ScheduledTask -TaskName $name}
  if($env:RABI_ACTION -eq 'restart'){Start-ScheduledTask -TaskName $name}
}
if($task.State -eq 'Running'){'active'}else{'inactive'}
`,
    { RABI_ACTION: action },
  );
  return result ? { loadState: "loaded", activeState: result } : undefined;
}
