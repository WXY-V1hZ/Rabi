import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/device/auth/approved")({
  component: DeviceApproved,
});

function DeviceApproved() {
  return (
    <main>
      <h1>已批准设备配对</h1>
      <p>你可以关闭此页面，返回终端查看配对结果。</p>
      <Link to="/devices">管理设备</Link>
    </main>
  );
}
