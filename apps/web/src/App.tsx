import { DevicePage } from "./device/DevicePage.tsx";

/** 在 `/device` 显示设备授权页面，其余路径显示 Rabi 首页。 */
export default function App() {
  return window.location.pathname === "/device" ? (
    <DevicePage />
  ) : (
    <h1>Rabi</h1>
  );
}
