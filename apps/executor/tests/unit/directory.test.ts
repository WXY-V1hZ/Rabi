import { mkdir, mkdtemp, rm, writeFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { it, expect } from "vitest";
import { listDirectories, directoryHandler } from "../../src/daemon/directory.ts";

it("只列出一级真实目录，保留中文和空格，忽略文件和链接", async ({ onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), "rabi-browse-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const child = join(root, "子 目录");
  await mkdir(child);
  await writeFile(join(root, "private"), "secret");
  await symlink(child, join(root, "link"), "junction");
  expect(await listDirectories(root)).toMatchObject({
    path: root,
    directories: [{ path: child, name: "子 目录" }],
  });
  expect(await listDirectories(child)).toEqual({ path: child, parent: root, directories: [] });
  expect(await listDirectories(join(root, "private"))).toBe("invalid");
  expect(await listDirectories(join(root, "absent"))).toBe("missing");
});
it("拒绝相对路径、空字节与上跳路径，忽略无效协议消息", async () => {
  for (const path of [".", "../", "/a/../b", "/bad\0path", ""])
    expect(await listDirectories(path)).toBe("invalid");
  const messages: string[] = [];
  const handle = directoryHandler((message) => messages.push(message));
  await handle("invalid");
  await handle(JSON.stringify({ type: "browse", path: null }));
  expect(messages).toEqual([]);
});
