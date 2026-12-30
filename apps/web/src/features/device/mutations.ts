import { mutationOptions } from "@tanstack/react-query";
import { ApiClient } from "../../lib/api.ts";
import { runtime } from "../../lib/runtime.ts";

type Approval = Parameters<typeof ApiClient.Service.device.approve>[0]["payload"];

export function approveDeviceOptions(userId: string, userCode: string | undefined) {
  return mutationOptions({
    mutationKey: ["device", userId, "approve", userCode],
    mutationFn: (payload: Approval) =>
      runtime.runPromise(ApiClient.use((api) => api.device.approve({ payload }))),
    networkMode: "always",
    retry: false,
    gcTime: 0,
  });
}

type Removal = Parameters<typeof ApiClient.Service.device.remove>[0]["payload"];

export function removeDeviceOptions(userId: string) {
  return mutationOptions({
    mutationKey: ["device", userId, "remove"],
    mutationFn: (payload: Removal) =>
      runtime.runPromise(ApiClient.use((api) => api.device.remove({ payload }))),
    networkMode: "always",
    retry: false,
    gcTime: 0,
  });
}
