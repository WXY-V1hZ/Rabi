import { ChildProcess } from "node:child_process";
import { beforeEach, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import open from "open";
import { vi } from "vitest";
import { Browser, BrowserOpenError } from "../../../src/cli/services/Browser.ts";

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

    expect(openDefaultBrowser.mock.calls.map(([target]) => target)).toContain(url);
  }),
);

it.effect.each([
  { url: "file:///tmp/confirmation.html", protocol: "file:" },
  { url: "mailto:test@example.test", protocol: "mailto:" },
])("拒绝 $protocol 链接且不唤起默认浏览器", ({ url }) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(openUrl(url));

    expect(error).toBeInstanceOf(BrowserOpenError);
    expect(openDefaultBrowser).not.toHaveBeenCalled();
  }),
);

it.effect("默认浏览器唤起失败时返回 BrowserOpenError", () =>
  Effect.gen(function* () {
    openDefaultBrowser.mockRejectedValue(new Error("No default browser configured"));

    const error = yield* Effect.flip(openUrl("https://rabi.example.test/device/auth"));

    expect(error).toBeInstanceOf(BrowserOpenError);
  }),
);
