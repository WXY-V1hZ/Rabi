import {
  createRootRouteWithContext,
  createRoute,
  lazyRouteComponent,
  redirect,
} from "@tanstack/react-router";
import { Option, Schema } from "effect";
import type { QueryClient } from "@tanstack/react-query";
import { currentAccountOptions } from "./features/auth/queries.ts";
import { WebLoginError, WebRedirect } from "@rabi/contracts";
import { DeviceApproved } from "./features/device/pages/DeviceApproved.tsx";

const AuthError = lazyRouteComponent(
  () => import("./features/auth/pages/AuthError.tsx"),
  "AuthError",
);
const isWebRedirect = Schema.is(WebRedirect);
const isWebLoginError = Schema.is(WebLoginError);

const root = createRootRouteWithContext<{ queryClient: QueryClient }>()();

const authenticated = createRoute({
  getParentRoute: () => root,
  id: "authenticated",
  beforeLoad: async ({ context, location }) => {
    const account = await context.queryClient.fetchQuery(currentAccountOptions);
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
  beforeLoad: async ({ context, search }) => {
    const account = await context.queryClient.fetchQuery(currentAccountOptions);
    if (Option.isSome(account)) {
      throw redirect({
        href: search.redirect ?? "/",
        replace: true,
      });
    }
  },
  component: lazyRouteComponent(() => import("./features/auth/pages/Login.tsx"), "Login"),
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
  component: lazyRouteComponent(
    () => import("./features/device/pages/DeviceAuth.tsx"),
    "DeviceAuth",
  ),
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
