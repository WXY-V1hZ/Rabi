import { Button } from "@base-ui/react";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { urls } from "../../../api.ts";
import { Option, Schema } from "effect";
import { currentAccountOptions } from "../queries.ts";
import { AuthError } from "./AuthError.tsx";
import { WebLoginError, WebRedirect } from "@rabi/contracts";

const loginErrorMessages = {
  cancelled: "已取消 GitHub 授权。",
  invalid_attempt: "登录请求无效或已过期，请重新登录。",
  unavailable: "登录服务暂时不可用，请稍后重试。",
} satisfies Record<typeof WebLoginError.Type, string>;

const isWebRedirect = Schema.is(WebRedirect);
const isWebLoginError = Schema.is(WebLoginError);

export const Route = createFileRoute("/login")({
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
  component: Login,
  errorComponent: AuthError,
});

function Login() {
  const { redirect, loginError } = Route.useSearch();
  const loginUrl = urls.webAuth.githubLogin({
    query: redirect === undefined ? {} : { redirect },
  });
  return (
    <main>
      <h1>登录 Rabi</h1>
      {loginError !== undefined && <p role="alert">{loginErrorMessages[loginError]}</p>}
      <Button nativeButton={false} render={<a href={loginUrl} />}>
        使用 GitHub 登录
      </Button>
    </main>
  );
}
