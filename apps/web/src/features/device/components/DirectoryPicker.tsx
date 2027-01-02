import { Button } from "@base-ui/react";
import { AccountChanged, DirectoryError } from "@rabi/contracts";
import { useQuery } from "@tanstack/react-query";
import { HttpApiError } from "effect/http-api";
import { useState } from "react";
import { directoryOptions, type BrowsePayload } from "../queries.ts";

type Props = Omit<BrowsePayload, "path"> & {
  onSelect: (path: string) => void;
  onCancel: () => void;
};

const errors = {
  offline: "设备已离线",
  timeout: "设备响应超时",
  busy: "设备繁忙",
  missing: "目录不存在",
  invalid: "路径无效",
  denied: "没有访问权限",
  tooLarge: "目录过大",
  failed: "读取目录失败",
} satisfies Record<DirectoryError["reason"], string>;

function explain(error: unknown) {
  if (error instanceof DirectoryError) return errors[error.reason];
  if (error instanceof AccountChanged || error instanceof HttpApiError.Unauthorized)
    return "登录状态已变化，请刷新页面";
  return "暂时无法读取目录";
}

export function DirectoryPicker({ deviceId, expectedUserId, onSelect, onCancel }: Props) {
  const [path, setPath] = useState<string | null>(null);
  const query = useQuery(directoryOptions({ deviceId, expectedUserId, path }));
  const directory = query.data;
  return (
    <section aria-label="选择目录">
      <Button onClick={() => setPath(null)}>主目录</Button>
      <Button onClick={onCancel}>取消</Button>
      {query.isPending && <p role="status">正在读取目录…</p>}
      {query.isError && (
        <p role="alert">
          {explain(query.error)} <Button onClick={() => void query.refetch()}>重试</Button>
        </p>
      )}
      {query.isSuccess && directory && (
        <>
          <p>
            <code>{directory.path}</code>
          </p>
          <Button disabled={directory.parent === null} onClick={() => setPath(directory.parent)}>
            上一级
          </Button>
          <Button onClick={() => onSelect(directory.path)}>选择当前目录</Button>
          {directory.directories.length === 0 ? (
            <p>没有子目录</p>
          ) : (
            <ul>
              {directory.directories.map((child) => (
                <li key={child.path}>
                  <Button onClick={() => setPath(child.path)}>{child.name}</Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
