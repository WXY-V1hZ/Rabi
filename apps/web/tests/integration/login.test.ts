// @vitest-environment jsdom
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { routeTree } from "../../src/router";

afterEach(() => {
  vi.unstubAllGlobals();
});

async function openLogin(path: string) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createRouter({ routeTree, history });
  vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
  await router.load();
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    root.render(createElement(RouterProvider, { router }));
    await vi.waitFor(() => expect(container.querySelector("a[href]")).toBeTruthy());
    const link = container.querySelector<HTMLAnchorElement>("a[href]")!;
    return {
      label: link.textContent,
      url: new URL(link.href),
      alert: container.querySelector('[role="alert"]')?.textContent,
    };
  } finally {
    root.unmount();
  }
}

it.each([
  ["/device/auth?userCode=ABCD1234&tab=1", "/device/auth?userCode=ABCD1234&tab=1"],
  [undefined, null],
  ["//example.org", null],
] as const)("GitHub 登录入口只传递合法回跳地址 %s", async (target, expected) => {
  const path = target === undefined ? "/login" : `/login?redirect=${encodeURIComponent(target)}`;
  const { label, url } = await openLogin(path);
  expect(label).toMatch(/GitHub/i);
  expect(url.origin).toBe(location.origin);
  expect(url.pathname).toBe("/api/user/auth/github/login");
  expect(url.searchParams.get("redirect")).toBe(expected);
});

it.each([
  ["cancelled", /取消/],
  ["invalid_attempt", /无效|过期|失效/],
  ["unavailable", /服务|稍后/],
] as const)("回调 %s 提示原因，重试只携带原回跳地址", async (error, reason) => {
  const target = "/device/auth?userCode=ABCD1234";
  const { alert, url } = await openLogin(
    `/login?loginError=${error}&redirect=${encodeURIComponent(target)}`,
  );
  expect(alert).toMatch(reason);
  expect(url.pathname).toBe("/api/user/auth/github/login");
  expect([...url.searchParams]).toEqual([["redirect", target]]);
});

it("忽略未知的登录错误", async () => {
  const { alert } = await openLogin("/login?loginError=unknown");
  expect(alert).toBeUndefined();
});
