import { queryOptions } from "@tanstack/react-query";
import { ApiClient } from "../../api.ts";
import { runtime } from "../../runtime.ts";

export function devicePreviewOptions(userId: string, userCode: string) {
  return queryOptions({
    queryKey: ["device", userId, "preview", userCode],
    queryFn: ({ signal }) =>
      runtime.runPromise(
        ApiClient.use((api) => api.device.preview({ payload: { userCode } })),
        { signal },
      ),
    retry: false,
    networkMode: "always",
    staleTime: Infinity,
    gcTime: 0,
  });
}
