import { createRootRoute, createRoute, redirect, useRouter } from "@tanstack/react-router";
import { DeviceAuthPage } from "./pages/DeviceAuthPage.tsx";
import { Effect, Option } from "effect";
import { runtime } from "./runtime";
import { Button } from "@base-ui/react";
import { ApiClient } from "./api";

export const getCurrentAccount = Effect.gen(function* () {
  const api = yield* ApiClient;
  return yield* api.webAuth.account().pipe(
    Effect.map(Option.some),
    Effect.catchTag("Unauthorized", () => Effect.succeed(Option.none())),
  );
});

const root = createRootRoute();

const authenticated = createRoute({
  getParentRoute: () => root,
  id: "authenticated",
  beforeLoad: async ({ location }) => {
    const account = await runtime.runPromise(getCurrentAccount);
    if (Option.isNone(account)) {
      throw redirect({
        to: "/login",
        search: { redirect: location.href },
        replace: true,
      });
    }
    return { account: account.value };
  },
  errorComponent: AuthErrorPage,
});

function AuthErrorPage() {
  const router = useRouter();
  return (
    <main>
      <p role="alert">无法获取当前账号，请稍后重试。</p>
      <Button type="button" onClick={() => void router.invalidate()}>
        重试
      </Button>
    </main>
  );
}

const login = createRoute({
  getParentRoute: () => root,
  path: "/login",
  validateSearch: (search) => ({
    redirect: typeof search.redirect === "string" ? search.redirect : undefined,
  }),
  component: () => <h1>登录</h1>,
});

const home = createRoute({
  getParentRoute: () => root,
  path: "/",
  component: () => (
    <main>
      <h1>Rabi</h1>
    </main>
  ),
});

const deviceAuth = createRoute({
  getParentRoute: () => authenticated,
  path: "/device/auth",
  component: DeviceAuthPage,
  validateSearch: (search) => ({
    userCode: typeof search.userCode === "string" ? String(search.userCode) : undefined,
  }),
});

export const routeTree = root.addChildren([home, login, authenticated.addChildren([deviceAuth])]);
