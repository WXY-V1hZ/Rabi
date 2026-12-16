// @vitest-environment jsdom
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";
import { routeTree } from "../../src/router";

const container = document.createElement("div");
document.body.append(container);
let root: ReturnType<typeof createRoot>;

const account = {
  userId: "7c19424f-07c7-4cca-9469-107daf8d69b2",
  provider: "github",
  providerUsername: "octocat",
};

async function renderPage(code: string, session: () => Response) {
  const preview = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
    if (url.pathname === "/api/user/auth/account") return Promise.resolve(session());
    return preview(input, init);
  });
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/device/auth?userCode=" + code] }),
  });
  await router.load();
  root = createRoot(container);
  root.render(createElement(RouterProvider, { router }));
  return router;
}

async function openPage(code: string) {
  await renderPage(code, () => Response.json(account));
  await vi.waitFor(() => expect(container.querySelector("input")).toBeTruthy());
}

afterEach(() => {
  root.unmount();
  vi.unstubAllGlobals();
});

it("短码完整后预览设备，更换短码时中断旧请求", async () => {
  let signal: AbortSignal | undefined;
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementationOnce((_, init) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>((_, reject) => {
        signal?.addEventListener("abort", () => reject(signal?.reason));
      });
    })
    .mockResolvedValueOnce(Response.json({ deviceName: "studio" }));
  vi.stubGlobal("fetch", fetch);
  await openPage("ABC");
  expect(fetch).not.toHaveBeenCalled();

  function paste(text: string) {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
    container.querySelector("input")!.dispatchEvent(event);
  }
  paste("abcd-1234");
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(container.querySelector('[role="status"]')).toBeTruthy();
  paste("EFGH5678");
  await vi.waitFor(() => expect(deviceNameInput()?.value).toBe("studio"));
  expect(signal?.aborted).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("链接带有效短码时直接预览，404 提示配对不可用", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(Response.json({ _tag: "PairingUnavailable" }, { status: 404 })),
  );
  await openPage("abcd-1234");
  await vi.waitFor(() =>
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/配对码?不可用/),
  );
});

it("预览服务异常时提示获取失败", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
  await openPage("abcd-1234");
  await vi.waitFor(() =>
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("获取设备信息失败"),
  );
});

it.each(["网络中断", "服务异常"])("%s后点击重试，用原短码重新预览", async (failure) => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  if (failure === "网络中断") fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  else fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
  fetch.mockResolvedValueOnce(Response.json({ deviceName: "studio" }));
  vi.stubGlobal("fetch", fetch);
  await openPage("abcd-1234");
  await vi.waitFor(() => expect(container.querySelector('[role="alert"]')).toBeTruthy());
  expect(fetch).toHaveBeenCalledTimes(1);
  const retry = Array.from(container.querySelectorAll("button")).find((button) =>
    button.textContent.includes("重试"),
  );
  expect(retry).toBeDefined();
  retry!.click();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(deviceNameInput()?.value).toBe("studio"));
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(await new Response(fetch.mock.calls[1]?.[1]?.body).json()).toEqual({
    userCode: "ABCD1234",
  });
});

function deviceNameInput() {
  return container.querySelector<HTMLInputElement>('input[name="deviceName"]');
}

it("设备名称保留编辑值，在本地按去除首尾空白后的长度校验", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ deviceName: "studio" }));
  vi.stubGlobal("fetch", fetch);
  await openPage("ABCD1234");
  await vi.waitFor(() => expect(deviceNameInput()?.value).toBe("studio"));
  const input = deviceNameInput()!;
  for (const value of ["   ", "a".repeat(101), "  " + "b".repeat(100) + "  "]) {
    Reflect.set(HTMLInputElement.prototype, "value", value, input);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => {
      expect(input.value).toBe(value);
      expect(input.getAttribute("aria-invalid") === "true").toBe(value.trim().length !== 100);
    });
  }
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("未登录时保留确认页地址并跳到登录页，不预览设备", async () => {
  const preview = vi.fn().mockResolvedValue(Response.json({ deviceName: "studio" }));
  vi.stubGlobal("fetch", preview);
  const router = await renderPage("ABCD1234", () => new Response(null, { status: 401 }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  expect(router.state.location.search).toMatchObject({
    redirect: "/device/auth?userCode=ABCD1234",
  });
  expect(preview).not.toHaveBeenCalled();
});

it("会话检查失败时保留地址，重试成功后显示账号和短码输入框", async () => {
  const session = vi
    .fn()
    .mockReturnValueOnce(new Response(null, { status: 503 }))
    .mockImplementation(() => Response.json(account));
  const router = await renderPage("ABC", session);
  await vi.waitFor(() => expect(container.querySelector("button")).toBeTruthy());
  expect(router.state.location.href).toBe("/device/auth?userCode=ABC");
  expect(container.querySelector("input")).toBeNull();
  container.querySelector("button")!.click();
  await vi.waitFor(() => expect(container.textContent).toContain("octocat"));
  expect(container.querySelector("input")).toBeTruthy();
});
