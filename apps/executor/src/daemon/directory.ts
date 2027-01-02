import { BrowseRequest, type BrowseResponse } from "@rabi/contracts";
import { Option, Schema } from "effect";
import { opendir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, normalize } from "node:path";

type Result = typeof BrowseResponse.Type.result;
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(BrowseRequest));

export async function listDirectories(path: string | null): Promise<Result> {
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

export function directoryHandler(send: (message: string) => void) {
  let active = 0;
  return async (message: string) => {
    const parsed = decode(message);
    if (Option.isNone(parsed)) return;
    const { requestId, path } = parsed.value;
    let result: Result = "busy";
    if (active < 8) {
      active++;
      try {
        result = await listDirectories(path);
      } finally {
        active--;
      }
    }
    const response: typeof BrowseResponse.Type = { type: "browseResult", requestId, result };
    send(JSON.stringify(response));
  };
}
