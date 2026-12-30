import { queryOptions } from "@tanstack/react-query";
import { Effect } from "effect";
import { ApiClient } from "../../lib/api.ts";
import { runtime } from "../../lib/runtime.ts";

const currentAccount = ApiClient.use((api) => api.webAuth.account()).pipe(
  Effect.asSome,
  Effect.catchTag("Unauthorized", () => Effect.succeedNone),
);

export const currentAccountOptions = queryOptions({
  queryKey: ["auth", "account"],
  queryFn: ({ signal }) => runtime.runPromise(currentAccount, { signal }),
  staleTime: 0,
  gcTime: 0,
  networkMode: "always",
  retry: false,
});
