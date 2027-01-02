import type { Directory, DirectoryFailure } from "@rabi/contracts";

import { opendir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, normalize } from "node:path";

type Result = typeof Directory.Type | typeof DirectoryFailure.Type;

export async function listDirectories(path: string | null, signal?: AbortSignal): Promise<Result> {
  try {
    const target = path ?? homedir();
    if (!isAbsolute(target) || target.includes("\0") || target.split(/[\\/]/).includes(".."))
      return "invalid";
    if (process.platform === "win32" && !/^[A-Za-z]:[\\/]/.test(target)) return "invalid";
    const current = normalize(target);
    const parent = dirname(current);
    const directories = [];
    let size = 0;
    for await (const entry of await opendir(current)) {
      if (signal?.aborted) return "failed";
      if (!entry.isDirectory()) continue;
      const child = join(current, entry.name);
      size += Buffer.byteLength(child) + Buffer.byteLength(entry.name);
      if (size > 512 * 1024 || directories.length >= 4096 || child.length > 32768)
        return "tooLarge";
      directories.push({ name: entry.name, path: child });
    }
    directories.sort((a, b) => a.name.localeCompare(b.name));
    return { path: current, parent: current === parent ? null : parent, directories };
  } catch (error) {
    switch ((error as NodeJS.ErrnoException).code) {
      case "EACCES":
      case "EPERM":
        return "denied";
      case "ENOENT":
        return "missing";
      case "ENOTDIR":
      case "EINVAL":
      case "ENAMETOOLONG":
        return "invalid";
      default:
        return "failed";
    }
  }
}
