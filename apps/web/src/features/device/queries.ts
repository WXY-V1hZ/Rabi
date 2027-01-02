import { queryOptions } from "@tanstack/react-query";
import { ApiClient } from "../../lib/api.ts";
import { runtime } from "../../lib/runtime.ts";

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

export function devicesOptions(userId: string) {
  return queryOptions({
    queryKey: ["device", userId, "list"],
    queryFn: ({ signal }) =>
      runtime.runPromise(
        ApiClient.use((api) => api.device.list()),
        { signal },
      ),
    refetchInterval: 3000,
    gcTime: 0,
    retry: false,
  });
}

export type BrowsePayload = Parameters<typeof ApiClient.Service.device.browse>[0]["payload"];

export function directoryOptions(payload: BrowsePayload) {
  return queryOptions({
    queryKey: ["device", payload.expectedUserId, "directory", payload.deviceId, payload.path],
    queryFn: ({ signal }) =>
      runtime.runPromise(
        ApiClient.use((api) => api.device.browse({ payload })),
        { signal },
      ),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    networkMode: "always",
  });
}
