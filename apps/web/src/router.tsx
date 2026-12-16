import { createRootRoute, createRoute, redirect } from "@tanstack/react-router";
import { DeviceAuth } from "./pages/DeviceAuth.tsx";
import { Duration, Effect, Exit, Option, Schema } from "effect";
import { runtime } from "./runtime";
import { ApiClient } from "./api";
import { WebLoginError, WebRedirect } from "@rabi/contracts";
import { Login } from "./pages/Login.tsx";
import { AuthError } from "./pages/AuthError.tsx";
import { DeviceApproved } from "./pages/DeviceApproved.tsx";

const isWebRedirect = Schema.is(WebRedirect);
const isWebLoginError = Schema.is(WebLoginError);

const renewSession = Effect.runSync(
  Effect.cachedWithTTL(
    ApiClient.use((api) => api.webAuth.renew()),
    (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero),
  ),
);

const getCurrentAccount = ApiClient.use((api) => api.webAuth.account()).pipe(
  Effect.tap(renewSession),
  Effect.map(Option.some),
  Effect.catchTag("Unauthorized", () => Effect.succeed(Option.none())),
);

const root = createRootRoute();

const authenticated = createRoute({
  getParentRoute: () => root,
  id: "authenticated",
  beforeLoad: async ({ location }) => {
    const account = await runtime.runPromise(getCurrentAccount);
    if (Option.isNone(account)) {
      throw redirect({
        to: "/login",
        search: { redirect: location.href, loginError: undefined },
        replace: true,
      });
    }
    return { account: account.value };
  },
  errorComponent: AuthError,
});

const login = createRoute({
  getParentRoute: () => root,
  path: "/login",
  validateSearch: (search) => ({
    redirect: isWebRedirect(search.redirect) ? search.redirect : undefined,
    loginError: isWebLoginError(search.loginError) ? search.loginError : undefined,
  }),
  beforeLoad: async ({ search }) => {
    const account = await runtime.runPromise(getCurrentAccount);
    if (Option.isSome(account)) {
      throw redirect({
        href: search.redirect ?? "/",
        replace: true,
      });
    }
  },
  component: Login,
  errorComponent: AuthError,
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
  component: DeviceAuth,
  validateSearch: (search) => ({
    userCode: typeof search.userCode === "string" ? String(search.userCode) : undefined,
  }),
});

const deviceApproved = createRoute({
  getParentRoute: () => authenticated,
  path: "/device/auth/approved",
  component: DeviceApproved,
});

export const routeTree = root.addChildren([
  home,
  login,
  authenticated.addChildren([deviceAuth, deviceApproved]),
]);
