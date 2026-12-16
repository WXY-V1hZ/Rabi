// @vitest-environment jsdom
import { createMemoryHistory, createRouter } from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function loadPage(
  status: 200 | 401 | 503,
  { path = "/device/auth", renew = () => new Response(null, { status: 204 }) } = {},
) {
  const { routeTree } = await import("../../src/router");
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    requests.push(`${method} ${url.pathname}`);
    if (url.pathname === "/api/user/auth/renew") {
      const response = renew();
      if (response.status === 401) status = 401;
      return response;
    }
    if (status !== 200) return new Response(null, { status });
    return Response.json({
      userId: "7c19424f-07c7-4cca-9469-107daf8d69b2",
      provider: "github",
      providerUsername: "octocat",
    });
  });
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createRouter({ routeTree, history });
  await router.load();
  return { requests, history, router };
}

it("首次确认会话有效后续期，再进入确认页时只检查账号", async () => {
  const { requests, history, router } = await loadPage(200);
  expect(requests).toEqual(["GET /api/user/auth/account", "POST /api/user/auth/renew"]);
  requests.length = 0;
  history.push("/");
  await router.load();
  history.push("/device/auth");
  await router.load();
  expect(requests).toEqual(["GET /api/user/auth/account"]);
});

it("未登录时不续期", async () => {
  const { requests } = await loadPage(401);
  expect(requests).toContain("GET /api/user/auth/account");
  expect(requests).not.toContain("POST /api/user/auth/renew");
});

it("续期服务异常后允许重试，成功后不再续期", async () => {
  const renew = vi
    .fn<() => Response>()
    .mockReturnValueOnce(new Response(null, { status: 503 }))
    .mockImplementation(() => new Response(null, { status: 204 }));
  const { router } = await loadPage(200, { renew });
  expect(router.state.matches.some((match) => match.status === "error")).toBe(true);
  expect(router.state.location.href).toBe("/device/auth");
  await router.invalidate();
  expect(router.state.matches.at(-1)?.status).toBe("success");
  await router.invalidate();
  expect(renew).toHaveBeenCalledTimes(2);
});

it("续期时会话已失效，跳到登录页并保留原地址", async () => {
  const { router } = await loadPage(200, { renew: () => new Response(null, { status: 401 }) });
  expect(router.state.location.pathname).toBe("/login");
  expect(router.state.location.search).toMatchObject({ redirect: "/device/auth" });
});

it("已登录访问登录页，保留设备确认页的短码并只续期一次", async () => {
  const target = "/device/auth?userCode=ABCD1234";
  const { router, requests } = await loadPage(200, {
    path: `/login?redirect=${encodeURIComponent(target)}`,
  });
  expect(router.state.location.href).toBe(target);
  expect(requests.filter((request) => request === "POST /api/user/auth/renew")).toHaveLength(1);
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
