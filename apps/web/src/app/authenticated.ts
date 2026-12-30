import { createFileRoute, redirect } from "@tanstack/react-router";
import { Option } from "effect";
import { currentAccountOptions } from "../features/auth/queries.ts";
import { AuthError } from "../features/auth/pages/AuthError.tsx";

export const Route = createFileRoute("/_authenticated")({
  beforeLoad: async ({ context, location }) => {
    const account = await context.queryClient.query(currentAccountOptions);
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
