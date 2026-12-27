import { createFileRoute, redirect } from "@tanstack/react-router";
import { Option } from "effect";
import { currentAccountOptions } from "./queries.ts";
import { AuthError } from "./pages/AuthError.tsx";

export const Route = createFileRoute("/_authenticated")({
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
