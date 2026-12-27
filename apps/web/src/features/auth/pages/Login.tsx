import { Button } from "@base-ui/react";
import { getRouteApi } from "@tanstack/react-router";
import { urls } from "../../../api.ts";
import { WebLoginError } from "@rabi/contracts";

const loginErrorMessages = {
  cancelled: "已取消 GitHub 授权。",
  invalid_attempt: "登录请求无效或已过期，请重新登录。",
  unavailable: "登录服务暂时不可用，请稍后重试。",
} satisfies Record<typeof WebLoginError.Type, string>;

const route = getRouteApi("/login");

export function Login() {
  const { redirect, loginError } = route.useSearch();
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
