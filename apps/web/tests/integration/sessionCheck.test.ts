// @vitest-environment jsdom
import { createTestRouter } from "../router.tsx";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
});

async function loadPage(status: 200 | 401 | 503, { path = "/device/auth" } = {}) {
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    requests.push(`${method} ${url.pathname}`);
    if (status !== 200) {
      const response = new Response(null, { status });
      if (status === 503) status = 200;
      return response;
    }
    return Response.json({
      userId: "7c19424f-07c7-4cca-9469-107daf8d69b2",
      provider: "github",
      providerUsername: "octocat",
    });
  });
  const { router, history } = createTestRouter(path);
  await router.load();
  return { requests, history, router };
}

it("首次和再次进入确认页都只查询账号", async () => {
  const { requests, history, router } = await loadPage(200);
  expect(requests).toEqual(["GET /api/user/auth/account"]);
  requests.length = 0;
  history.push("/");
  await router.load();
  history.push("/device/auth");
  await router.load();
  expect(requests).toEqual(["GET /api/user/auth/account"]);
});

it("查询账号失败后保留地址并允许重试", async () => {
  const { router, requests } = await loadPage(503);
  expect(router.state.matches.some((match) => match.status === "error")).toBe(true);
  expect(router.state.location.href).toBe("/device/auth");
  await router.invalidate();
  expect(router.state.matches.at(-1)?.status).toBe("success");
  expect(requests).toEqual(["GET /api/user/auth/account", "GET /api/user/auth/account"]);
});

it("会话已失效，跳到登录页并保留原地址", async () => {
  const { router } = await loadPage(401);
  expect(router.state.location.pathname).toBe("/login");
  expect(router.state.location.search).toMatchObject({ redirect: "/device/auth" });
});

it("已登录访问登录页，保留设备确认页的短码并重新检查账号", async () => {
  const target = "/device/auth?userCode=ABCD1234";
  const { router, requests } = await loadPage(200, {
    path: `/login?redirect=${encodeURIComponent(target)}`,
  });
  expect(router.state.location.href).toBe(target);
  expect(requests).toEqual(["GET /api/user/auth/account", "GET /api/user/auth/account"]);
});

it.each(["/login", "/login?redirect=%2F%2Fexample.org"])(
  "已登录访问 %s 时回到首页",
  async (path) => {
    const { router } = await loadPage(200, { path });
    expect(router.state.location.href).toBe("/");
  },
);

it("未登录直接访问登录页只检查会话，等待用户发起登录", async () => {
  const { router, requests } = await loadPage(401, { path: "/login" });
  expect(router.state.location.pathname).toBe("/login");
  expect(requests).toEqual(["GET /api/user/auth/account"]);
});

it("从确认页进入批准成功页时重新鉴权，旧账号不能让失效会话通过", async () => {
  const { router, history } = await loadPage(200);
  const fetch = vi.fn(() => Promise.resolve(new Response(null, { status: 401 })));
  vi.stubGlobal("fetch", fetch);
  history.push("/device/auth/approved");
  await router.load();
  expect(router.state.location.pathname).toBe("/login");
  expect(router.state.location.search).toMatchObject({ redirect: "/device/auth/approved" });
});

it("首页公开可访问，不查询账号", async () => {
  const { router, requests } = await loadPage(401, { path: "/" });
  expect(router.state.location.pathname).toBe("/");
  expect(requests).toEqual([]);
});
