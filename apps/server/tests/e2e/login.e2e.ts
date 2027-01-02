import { createCli } from "./cli.ts";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, rename, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { expect, it, type TestContext } from "vitest";
import { openPreview } from "../../../web/tests/preview.ts";
import { openTestServer } from "../helpers/server.ts";

async function setup({ onTestFinished }: TestContext) {
  const home = await mkdtemp(join(tmpdir(), "rabi-e2e-"));
  onTestFinished(() => rm(home, { recursive: true, force: true }));
  const github = createServer((req, res) => {
    const params = new URL(req.url!, "http://127.0.0.1").searchParams;
    const callback = new URL("/api/user/auth/github/callback", publicOrigin);
    if (params.get("redirect_uri") !== callback.href) return res.writeHead(400).end();
    callback.searchParams.set("code", "1:rabi:" + params.get("code_challenge"));
    callback.searchParams.set("state", params.get("state")!);
    callback.searchParams.set("iss", "https://github.com/login/oauth");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    const denied = new URL(callback);
    denied.searchParams.delete("code");
    denied.searchParams.set("error", "access_denied");
    res.end(`<a href="${callback.href}">授权</a><a href="${denied.href}">拒绝</a>`);
  });
  github.listen(0, "127.0.0.1");
  await once(github, "listening");
  onTestFinished(() => github[Symbol.asyncDispose]());
  const address = github.address();
  if (!address || typeof address === "string") throw new Error("授权端口不可用");
  const provider = "http://127.0.0.1:" + address.port;
  const { publicOrigin, hasLog } = await openTestServer(onTestFinished, {
    async getWebOrigin(target) {
      const web = await openPreview(join(home, "web"), target, provider);
      onTestFinished(() => web.close());
      const address = web.httpServer.address();
      if (!address || typeof address === "string") throw new Error("测试端口不可用");
      return "http://localhost:" + address.port;
    },
  });
  const browser = await chromium.launch({ channel: "chrome" });
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  return { home, publicOrigin, page, hasLog };
}

it("登录绑定 Cookie 丢失后拒绝回调，重新登录可以建立会话", async (context) => {
  const { page, publicOrigin, hasLog } = await setup(context);
  await page.goto(publicOrigin + "/login");
  await page.getByText("使用 GitHub 登录").click();
  await page.getByText("授权").waitFor();
  await page.context().clearCookies();
  await page.getByText("授权").click();
  await page.getByText("登录请求无效或已过期，请重新登录。").waitFor();
  const account = () => page.request.get(publicOrigin + "/api/user/auth/account");
  expect((await account()).status()).toBe(401);
  await expect.poll(() => hasLog("未收到匹配的登录 Cookie")).toBe(true);
  await page.getByText("使用 GitHub 登录").click();
  await page.getByText("授权").click();
  await page.getByRole("heading", { name: "Rabi" }).waitFor();
  expect((await account()).status()).toBe(200);
});

it("拒绝授权后保持未登录，重试恢复配对地址，退出后再次访问需登录", async (context) => {
  const { page, publicOrigin } = await setup(context);
  const target = publicOrigin + "/device/auth?userCode=ABCD1234";
  await page.goto(target);
  await page.getByText("使用 GitHub 登录").click();
  await page.getByText("拒绝").click();
  await page.getByText("已取消 GitHub 授权。").waitFor();
  expect((await page.request.get(publicOrigin + "/api/user/auth/account")).status()).toBe(401);
  await page.getByText("使用 GitHub 登录").click();
  await page.getByText("授权").click();
  await page.getByText("当前账号：rabi").waitFor();
  expect(page.url()).toBe(target);
  expect((await page.request.post(publicOrigin + "/api/user/auth/logout")).status()).toBe(204);
  await page.reload();
  await page.getByText("使用 GitHub 登录").waitFor();
  expect(new URL(page.url()).pathname).toBe("/login");
});

it.for(["loaded", "not-found"] as const)(
  "本地服务状态为 %s 时，跨站登录批准配对后可复用设备凭据",
  async (service, context) => {
    const { home, publicOrigin, page } = await setup(context);
    const cli = await createCli(home, publicOrigin, service, context.onTestFinished);
    const first = cli();
    await expect.poll(() => first.output().includes("userCode="), { timeout: 5000 }).toBe(true);
    const link = first
      .output()
      .match(/http:\/\/localhost:\d+\/device\/auth\?userCode=[A-Z0-9]{8}/)?.[0];
    if (!link || new URL(link).origin !== publicOrigin) throw new Error("未生成本地配对链接");
    await page.goto(link);
    await page.getByText("使用 GitHub 登录").click();
    await page.getByText("授权").click();
    await page.locator("h1").waitFor();
    expect(new URL(page.url()).pathname).toBe("/device/auth");
    await page.getByText("当前账号：rabi").waitFor();
    await page.getByLabel("设备名称").fill("E2E");
    await page.getByRole("button", { name: "添加设备" }).click();
    await page.getByText("已批准设备配对").waitFor();
    expect((await first.closed)[0]).toBe(service === "loaded" ? 0 : 1);
    if (service === "not-found") {
      expect(first.output().includes("设备已添加，但本地服务不存在")).toBe(true);
    }
    const credential = await stat(join(home, ".rabi", "credential.json"));
    expect(credential.mode & 0o777).toBe(0o600);
    await page.goto(link);
    await page.getByText("配对码不可用，请重新输入。").waitFor();
    expect(await page.getByRole("button", { name: "添加设备" }).count()).toBe(0);
    const second = cli();
    await expect
      .poll(() => second.output().includes("该设备已被绑定"), { timeout: 5000 })
      .toBe(true);
    expect((await second.closed)[0]).toBe(0);
    expect(second.output().includes("userCode=")).toBe(false);
    if (service === "loaded") {
      await page.goto(publicOrigin + "/devices");
      await page.getByText("离线", { exact: true }).waitFor();
      const daemon = cli("daemon");
      await expect.poll(daemon.output, { timeout: 5000 }).toContain("设备已连接");
      await page.getByText("在线", { exact: true }).waitFor();
      const project = join(home, "示例项目");
      await mkdir(project);
      const click = async (name: string) => page.getByRole("button", { name, exact: true }).click();
      await click("浏览目录");
      await page.getByRole("button", { name: "示例项目" }).waitFor();
      const moved = join(home, "已移动");
      await rename(project, moved);
      await click("示例项目");
      await page.getByRole("alert").filter({ hasText: "目录不存在" }).waitFor();
      await rename(moved, project);
      await click("重试");
      await page.getByText("没有子目录").waitFor();
      await click("上一级");
      await click("示例项目");
      await click("选择当前目录");
      await page.getByText("已选择目录：" + project, { exact: true }).waitFor();
      await click("浏览目录");
      await click("取消");
      await page.getByText("已选择目录：" + project, { exact: true }).waitFor();
      const replacement = cli("daemon");
      await expect.poll(replacement.output, { timeout: 5000 }).toContain("设备已连接");
      expect((await daemon.closed)[0]).toBe(0);
      expect(daemon.output()).toContain("接替");
      page.once("dialog", (dialog) => dialog.accept());
      await page.getByRole("button", { name: "删除" }).click();
      await page.getByText("还没有设备。", { exact: false }).waitFor();
      expect((await replacement.closed)[0]).toBe(1);
      expect(replacement.output()).toContain("rabi login");
      const revoked = cli("daemon");
      expect((await revoked.closed)[0]).toBe(1);
      expect(revoked.output()).toContain("rabi login");
    }
  },
);
