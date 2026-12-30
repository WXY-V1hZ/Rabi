import { Button } from "@base-ui/react";
import { AccountChanged } from "@rabi/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { HttpApiError } from "effect/http-api";
import { useEffect } from "react";
import { devicesOptions } from "../queries.ts";
import { removeDeviceOptions } from "../mutations.ts";

export const Route = createFileRoute("/_authenticated/devices")({ component: Devices });

function Devices() {
  const { account } = Route.useRouteContext();
  return <DeviceList key={account.userId} />;
}

function DeviceList() {
  const { account } = Route.useRouteContext();
  const router = useRouter();
  const client = useQueryClient();
  const options = devicesOptions(account.userId);
  const list = useQuery(options);
  const removal = useMutation({
    ...removeDeviceOptions(account.userId),
    onSuccess: () => client.invalidateQueries({ queryKey: options.queryKey }),
  });
  const changed =
    (list.data !== undefined && list.data.userId !== account.userId) ||
    list.error instanceof HttpApiError.Unauthorized ||
    removal.error instanceof HttpApiError.Unauthorized ||
    removal.error instanceof AccountChanged;
  useEffect(() => {
    if (changed) void router.invalidate();
  }, [changed, router]);
  if (changed) return <p role="status">正在重新确认账号…</p>;
  return (
    <main className="mx-auto max-w-2xl px-6 py-12 text-zinc-900">
      <header className="mb-8 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">我的设备</h1>
        <Link
          className="rounded-lg bg-zinc-900 px-4 py-2 text-sm text-white"
          to="/device/auth"
          search={{ userCode: undefined }}
        >
          添加设备
        </Link>
      </header>
      {list.isPending && <p role="status">正在获取设备…</p>}
      {list.isError && (
        <p role="alert">
          暂时无法获取设备。
          <Button onClick={() => void list.refetch()} className="underline">
            重试
          </Button>
        </p>
      )}
      {removal.isError && <p role="alert">删除失败，请刷新后重试。</p>}
      {list.isSuccess &&
        (list.data.devices.length === 0 ? (
          <p>
            还没有设备。在目标设备上运行 <code>rabi login</code> 开始配对。
          </p>
        ) : (
          <ul className="divide-y divide-zinc-200 rounded-xl border border-zinc-200">
            {list.data.devices.map(({ deviceId, name, online }) => (
              <li key={deviceId} className="flex items-center gap-4 p-5">
                <div className="min-w-0 flex-1">
                  <h2 className="break-all font-medium">{name}</h2>
                  <code className="break-all text-xs text-zinc-500">{deviceId}</code>
                </div>
                <span className={online ? "text-emerald-700" : "text-zinc-500"}>
                  {online ? "在线" : "离线"}
                </span>
                <Button
                  className="text-sm text-red-700 disabled:opacity-50"
                  disabled={removal.isPending}
                  onClick={() => {
                    if (window.confirm(`删除设备「${name}」？连接将断开，重新接入需要再次配对。`))
                      removal.mutate({ deviceId, expectedUserId: account.userId });
                  }}
                >
                  删除
                </Button>
              </li>
            ))}
          </ul>
        ))}
    </main>
  );
}
