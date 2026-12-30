import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export async function createLogin(
  home: string,
  origin: string,
  service: "loaded" | "not-found",
  onCleanup: (cleanup: () => Promise<void>) => void,
) {
  await writeFile(
    join(home, "systemctl"),
    `#!/bin/sh
echo LoadState=${service}
echo ActiveState=${service === "loaded" ? "active" : "inactive"}
`,
    { mode: 0o700 },
  );
  const cli = fileURLToPath(new URL("../../../executor/src/index.ts", import.meta.url));
  return () => {
    const child = spawn(
      process.execPath,
      ["--import", new URL("./browser.mjs", import.meta.url).href, cli, "login"],
      {
        env: { HOME: home, PATH: home, RABI_SERVER_URL: origin },
      },
    );
    const closed = once(child, "close");
    onCleanup(async () => {
      if (child.exitCode === null) child.kill();
      await closed;
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
    });
    return { closed, output: () => output };
  };
}
