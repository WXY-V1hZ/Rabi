import { Button } from "@base-ui/react";
import { AccountChanged } from "@rabi/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { HttpApiError } from "effect/http-api";
import { DirectoryPicker } from "../components/DirectoryPicker.tsx";
import { useEffect, useState } from "react";
import { devicesOptions, type BrowsePayload } from "../queries.ts";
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
    <main>
      <header>
        <h1>我的设备</h1>
        <Link to="/device/auth" search={{ userCode: undefined }}>
          添加设备
        </Link>
      </header>
      {list.isPending && <p role="status">正在获取设备…</p>}
      {list.isError && (
        <p role="alert">
          暂时无法获取设备。
          <Button onClick={() => void list.refetch()}>重试</Button>
        </p>
      )}
      {removal.isError && <p role="alert">删除失败，请刷新后重试。</p>}
      {list.isSuccess &&
        (list.data.devices.length === 0 ? (
          <p>
            还没有设备。在目标设备上运行 <code>rabi login</code> 开始配对。
          </p>
        ) : (
          <ul>
            {list.data.devices.map(({ deviceId, name, online }) => (
              <li key={deviceId}>
                <div>
                  <h2>{name}</h2>
                  <code>{deviceId}</code>
                </div>
                <span>{online ? "在线" : "离线"}</span>
                {online && <BrowseDevice deviceId={deviceId} expectedUserId={account.userId} />}
                <Button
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

function BrowseDevice(props: Omit<BrowsePayload, "path">) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string>();
  if (open)
    return (
      <DirectoryPicker
        {...props}
        onCancel={() => setOpen(false)}
        onSelect={(path) => {
          setSelected(path);
          setOpen(false);
        }}
      />
    );
  return (
    <>
      <Button onClick={() => setOpen(true)}>浏览目录</Button>
      {selected && <p role="status">已选择目录：{selected}</p>}
    </>
  );
}
