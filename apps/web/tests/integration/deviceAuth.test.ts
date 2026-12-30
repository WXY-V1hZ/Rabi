// @vitest-environment jsdom
import { createRoot } from "react-dom/client";
import { createTestRouter } from "../router.tsx";
import { afterEach, expect, it, vi } from "vitest";

const container = document.createElement("div");
document.body.append(container);
let root: ReturnType<typeof createRoot>;

const account = {
  userId: "7c19424f-07c7-4cca-9469-107daf8d69b2",
  provider: "github",
  providerUsername: "octocat",
};

async function renderPage(path: string, session: () => Response) {
  const preview = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
    if (url.pathname === "/api/user/auth/account") return Promise.resolve(session());
    return preview(input, init);
  });
  const { router, app } = createTestRouter(path);
  await router.load();
  root = createRoot(container);
  root.render(app);
  return router;
}

async function openPage(code: string) {
  await renderPage("/device/auth?userCode=" + code, () => Response.json(account));
  await vi.waitFor(() => expect(container.querySelector("input")).toBeTruthy());
}

afterEach(() => {
  root.unmount();
  vi.unstubAllGlobals();
});

function paste(text: string) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
  container.querySelector("input")!.dispatchEvent(event);
}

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
  const router = await renderPage(
    "/device/auth?userCode=ABCD1234&tab=1",
    () => new Response(null, { status: 401 }),
  );
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  expect(router.history.length).toBe(1);
  expect(router.state.location.search).toMatchObject({
    redirect: "/device/auth?userCode=ABCD1234&tab=1",
  });
  expect(preview).not.toHaveBeenCalled();
});

it("会话检查失败时保留地址，重试成功后显示账号和短码输入框", async () => {
  const session = vi
    .fn()
    .mockReturnValueOnce(new Response(null, { status: 503 }))
    .mockImplementation(() => Response.json(account));
  const router = await renderPage("/device/auth?userCode=ABC", session);
  await vi.waitFor(() => expect(container.querySelector("button")).toBeTruthy());
  expect(router.state.location.href).toBe("/device/auth?userCode=ABC");
  expect(container.querySelector("input")).toBeNull();
  container.querySelector("button")!.click();
  await vi.waitFor(() => expect(container.textContent).toContain("octocat"));
  expect(container.querySelector("input")).toBeTruthy();
});

it("预览时会话失效，登录回跳只保留规范化的配对短码", async () => {
  let expired = false;
  vi.stubGlobal("fetch", async () => {
    expired = true;
    return new Response(null, { status: 401 });
  });
  const router = await renderPage("/device/auth?userCode=abcd-1234&tab=1", () =>
    expired ? new Response(null, { status: 401 }) : Response.json(account),
  );
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  expect(router.history.length).toBe(1);
  expect(router.state.location.search).toMatchObject({
    redirect: "/device/auth?userCode=ABCD1234",
  });
});

it("直接打开批准成功页只提示返回终端，不请求配对信息", async () => {
  const pairing = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", pairing);
  const session = vi.fn(() => Response.json(account));
  await renderPage("/device/auth/approved", session);
  await vi.waitFor(() => expect(container.textContent).toContain("终端"));
  expect(session).toHaveBeenCalled();
  expect(container.querySelector("input")).toBeNull();
  expect(pairing).not.toHaveBeenCalled();
});

it("未登录访问批准成功页时保留回跳地址", async () => {
  const path = "/device/auth/approved";
  const router = await renderPage(path, () => new Response(null, { status: 401 }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  expect(router.state.location.search).toMatchObject({ redirect: path });
});

it("点击添加设备后提交确认信息，批准期间锁定输入，成功后替换确认页", async () => {
  let resolveApproval!: (response: Response) => void;
  const approval = new Promise<Response>((resolve) => {
    resolveApproval = resolve;
  });
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ deviceName: "studio" }))
    .mockReturnValue(approval);
  vi.stubGlobal("fetch", fetch);
  const router = await renderPage("/device/auth?userCode=abcd-1234", () => Response.json(account));
  await vi.waitFor(() => expect(deviceNameInput()?.value).toBe("studio"));
  const button = Array.from(container.querySelectorAll("button")).find((element) =>
    element.textContent?.includes("添加设备"),
  );
  expect(button).toBeDefined();
  const input = deviceNameInput()!;
  async function edit(value: string) {
    Reflect.set(HTMLInputElement.prototype, "value", value, input);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(button!.disabled).toBe(!value.trim()));
  }
  await edit("   ");
  await edit("  office  ");
  expect(fetch).toHaveBeenCalledTimes(1);
  button!.click();
  button!.click();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  const [url, init] = fetch.mock.calls[1]!;
  expect(new URL(url instanceof Request ? url.url : url, location.origin).pathname).toBe(
    "/api/user/device/approve",
  );
  expect(init?.method).toBe("POST");
  expect(await new Response(init?.body).json()).toEqual({
    userCode: "ABCD1234",
    deviceName: "office",
    expectedUserId: account.userId,
  });
  expect(button!.disabled).toBe(true);
  expect(cancelButton()?.disabled).toBe(true);
  expect(input.disabled).toBe(true);
  expect(container.querySelector<HTMLInputElement>("input")?.disabled).toBe(true);
  button!.click();
  resolveApproval(new Response(null, { status: 204 }));
  await vi.waitFor(() => expect(router.state.location.href).toBe("/device/auth/approved"));
  expect(router.history.length).toBe(1);
  expect(fetch).toHaveBeenCalledTimes(2);
});

function approve() {
  Array.from(container.querySelectorAll("button"))
    .find((button) => button.textContent?.includes("添加设备"))!
    .click();
}

it("批准响应丢失后保留设备名，手动重试原请求，无需重新预览", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ deviceName: "studio" }))
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetch);
  const router = await renderPage("/device/auth?userCode=ABCD1234", () => Response.json(account));
  await vi.waitFor(() => expect(deviceNameInput()?.value).toBe("studio"));
  const input = deviceNameInput()!;
  Reflect.set(HTMLInputElement.prototype, "value", "office", input);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  approve();
  await vi.waitFor(() => expect(container.querySelector('[role="alert"]')).toBeTruthy());
  expect(deviceNameInput()?.value).toBe("office");
  expect(fetch).toHaveBeenCalledTimes(2);
  approve();
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/device/auth/approved"));
  expect(fetch).toHaveBeenCalledTimes(3);
  for (const [, init] of fetch.mock.calls.slice(1)) {
    expect(await new Response(init?.body).json()).toEqual({
      userCode: "ABCD1234",
      deviceName: "office",
      expectedUserId: account.userId,
    });
  }
});

it("批准时会话失效，替换到登录页且回跳只保留规范化短码", async () => {
  let expired = false;
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ deviceName: "studio" }))
    .mockImplementationOnce(async () => {
      expired = true;
      return new Response(null, { status: 401 });
    });
  vi.stubGlobal("fetch", fetch);
  const router = await renderPage("/device/auth?userCode=abcd-1234&tab=1", () =>
    expired ? new Response(null, { status: 401 }) : Response.json(account),
  );
  await vi.waitFor(() => expect(deviceNameInput()?.value).toBe("studio"));
  const input = deviceNameInput()!;
  Reflect.set(HTMLInputElement.prototype, "value", "office", input);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  approve();
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  expect(router.state.location.search).toMatchObject({
    redirect: "/device/auth?userCode=ABCD1234",
  });
  expect(router.history.length).toBe(1);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("批准时配对不可用，清除旧预览并允许输入新短码", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ deviceName: "studio" }))
    .mockResolvedValueOnce(Response.json({ _tag: "PairingUnavailable" }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ deviceName: "laptop" }));
  vi.stubGlobal("fetch", fetch);
  await openPage("ABCD1234");
  await vi.waitFor(() => expect(deviceNameInput()?.value).toBe("studio"));
  approve();
  await vi.waitFor(() =>
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/配对码?不可用/),
  );
  expect(deviceNameInput()).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
  paste("EFGH5678");
  await vi.waitFor(() => expect(deviceNameInput()?.value).toBe("laptop"));
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(await new Response(fetch.mock.calls[2]?.[1]?.body).json()).toEqual({
    userCode: "EFGH5678",
  });
});

it("批准时账号已变化，重新获取账号和预览，等待用户再次确认", async () => {
  const nextAccount = {
    ...account,
    userId: "a4dd80e8-6e9d-4ddf-8d60-100171903038",
    providerUsername: "another-user",
  };
  let current = account;
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ deviceName: "studio" }))
    .mockImplementationOnce(async () => {
      current = nextAccount;
      return Response.json({ _tag: "AccountChanged" }, { status: 409 });
    })
    .mockResolvedValueOnce(Response.json({ deviceName: "studio" }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetch);
  const router = await renderPage("/device/auth?userCode=ABCD1234", () => Response.json(current));
  await vi.waitFor(() => expect(deviceNameInput()?.value).toBe("studio"));
  const input = deviceNameInput()!;
  Reflect.set(HTMLInputElement.prototype, "value", "office", input);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  approve();
  await vi.waitFor(() => {
    expect(container.textContent).toContain(nextAccount.providerUsername);
    expect(deviceNameInput()?.value).toBe("studio");
  });
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(await new Response(fetch.mock.calls[1]?.[1]?.body).json()).toMatchObject({
    expectedUserId: account.userId,
    deviceName: "office",
  });
  expect(await new Response(fetch.mock.calls[2]?.[1]?.body).json()).toEqual({
    userCode: "ABCD1234",
  });
  approve();
  await vi.waitFor(() => expect(router.state.location.href).toBe("/device/auth/approved"));
  expect(await new Response(fetch.mock.calls[3]?.[1]?.body).json()).toEqual({
    userCode: "ABCD1234",
    deviceName: "studio",
    expectedUserId: nextAccount.userId,
  });
});

function cancelButton() {
  return Array.from(container.querySelectorAll("button")).find((button) =>
    button.textContent.includes("取消"),
  );
}

it.each(["", "ABCD1234"])("短码为 %j 时可取消并返回首页，不改变服务端配对状态", async (code) => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(Response.json({ deviceName: "studio" }));
  vi.stubGlobal("fetch", fetch);
  const router = await renderPage("/device/auth?userCode=" + code, () => Response.json(account));
  await vi.waitFor(() =>
    expect(code ? deviceNameInput() : container.querySelector("input")).toBeTruthy(),
  );
  expect(cancelButton()?.disabled).toBe(false);
  cancelButton()!.click();
  await vi.waitFor(() => expect(router.state.location.href).toBe("/"));
  expect(fetch).toHaveBeenCalledTimes(code ? 1 : 0);
});

it("预览尚未返回时取消，返回首页并中断预览请求", async () => {
  let signal: AbortSignal | undefined;
  const fetch = vi.fn<typeof globalThis.fetch>((_, init) => {
    signal = init?.signal ?? undefined;
    return new Promise<Response>((_, reject) => {
      signal?.addEventListener("abort", () => reject(signal?.reason));
    });
  });
  vi.stubGlobal("fetch", fetch);
  const router = await renderPage("/device/auth?userCode=ABCD1234", () => Response.json(account));
  await vi.waitFor(() => expect(signal?.aborted).toBe(false));
  cancelButton()!.click();
  await vi.waitFor(() => {
    expect(router.state.location.href).toBe("/");
    expect(signal?.aborted).toBe(true);
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("账号冲突后即使重新查到原账号，也清除草稿并重新预览", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ deviceName: "studio" }))
    .mockResolvedValueOnce(Response.json({ _tag: "AccountChanged" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ deviceName: "laptop" }));
  vi.stubGlobal("fetch", fetch);
  const session = vi.fn(() => Response.json(account));
  await renderPage("/device/auth?userCode=ABCD1234", session);
  await vi.waitFor(() => expect(deviceNameInput()?.value).toBe("studio"));
  const input = deviceNameInput()!;
  Reflect.set(HTMLInputElement.prototype, "value", "office", input);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  approve();
  await vi.waitFor(() => expect(deviceNameInput()?.value).toBe("laptop"));
  expect(session).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("离线批准立即报告失败，联网后等待用户手动重试", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ deviceName: "studio" }))
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetch);
  await openPage("ABCD1234");
  await vi.waitFor(() => expect(deviceNameInput()?.value).toBe("studio"));
  window.dispatchEvent(new Event("offline"));
  try {
    approve();
    await vi.waitFor(() =>
      expect(container.querySelector('[role="alert"]')?.textContent).toContain("添加设备失败"),
    );
  } finally {
    window.dispatchEvent(new Event("online"));
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(deviceNameInput()?.value).toBe("studio");
});

it("重新聚焦不刷新预览，离开后再次进入同一短码重新预览", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ deviceName: "studio" }))
    .mockResolvedValueOnce(Response.json({ deviceName: "laptop" }));
  vi.stubGlobal("fetch", fetch);
  const path = "/device/auth?userCode=ABCD1234";
  const router = await renderPage(path, () => Response.json(account));
  await vi.waitFor(() => expect(deviceNameInput()?.value).toBe("studio"));
  window.dispatchEvent(new Event("visibilitychange"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(fetch).toHaveBeenCalledTimes(1);
  cancelButton()!.click();
  await vi.waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Rabi"));
  router.history.push(path);
  await vi.waitFor(() => expect(deviceNameInput()?.value).toBe("laptop"));
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("批准期间离开后重进同一配对，旧请求结束前不能再次提交", async () => {
  let resolveApproval!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    resolveApproval = resolve;
  });
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ deviceName: "studio" }))
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(Response.json({ deviceName: "studio" }));
  vi.stubGlobal("fetch", fetch);
  const path = "/device/auth?userCode=ABCD1234";
  const router = await renderPage(path, () => Response.json(account));
  await vi.waitFor(() => expect(deviceNameInput()?.value).toBe("studio"));
  approve();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  router.history.push("/");
  await vi.waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Rabi"));
  router.history.push(path);
  await vi.waitFor(() => expect(deviceNameInput()?.disabled).toBe(true));
  const submitting = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "正在添加…",
  );
  expect(submitting?.disabled).toBe(true);
  submitting!.click();
  expect(fetch).toHaveBeenCalledTimes(3);
  resolveApproval(new Response(null, { status: 503 }));
  await vi.waitFor(() => expect(deviceNameInput()?.disabled).toBe(false));
  expect(router.state.location.href).toBe(path);
});
