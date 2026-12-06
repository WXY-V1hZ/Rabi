import { ChildProcess } from "node:child_process";
import { beforeEach, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import open from "open";
import { vi } from "vitest";
import { Browser, BrowserOpenError } from "@/cli/services/Browser";

vi.mock("open", () => ({ default: vi.fn() }));

const openDefaultBrowser = vi.mocked(open);
const openUrl = (url: string) =>
  Browser.use((browser) => browser.open(new URL(url))).pipe(Effect.provide(Browser.layer));

beforeEach(() => {
  openDefaultBrowser.mockReset();
});

it.effect.each([
  "http://localhost:3000/device/auth?userCode=ABCD1234",
  "https://rabi.example.test/device/auth?userCode=ABCD1234",
])("用默认浏览器打开确认链接 %s", (url) =>
  Effect.gen(function* () {
    openDefaultBrowser.mockResolvedValue(new ChildProcess());

    yield* openUrl(url);

    expect(openDefaultBrowser).toHaveBeenCalledExactlyOnceWith(url);
  }),
);

it.effect.each([
  { url: "file:///tmp/confirmation.html", protocol: "file:" },
  { url: "mailto:test@example.test", protocol: "mailto:" },
])("拒绝 $protocol 链接且不唤起默认浏览器", ({ url, protocol }) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(openUrl(url));

    expect(error).toBeInstanceOf(BrowserOpenError);
    expect(error.message).toContain(protocol);
    expect(openDefaultBrowser).not.toHaveBeenCalled();
  }),
);

it.effect("默认浏览器唤起失败时返回 BrowserOpenError 并保留失败原因", () =>
  Effect.gen(function* () {
    openDefaultBrowser.mockRejectedValue(new Error("No default browser configured"));

    const error = yield* Effect.flip(openUrl("https://rabi.example.test/device/auth"));

    expect(error).toBeInstanceOf(BrowserOpenError);
    expect(error.message).toContain("No default browser configured");
  }),
);
