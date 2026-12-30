import { index, layout, rootRoute, route } from "@tanstack/virtual-file-routes";

export const routes = rootRoute("app/root.ts", [
  index("features/home/pages/Home.tsx"),
  route("/login", "features/auth/pages/Login.tsx"),
  layout("authenticated", "app/authenticated.ts", [
    route("/devices", "features/device/pages/Devices.tsx"),
    route("/device/auth", [
      index("features/device/pages/DeviceAuth.tsx"),
      route("/approved", "features/device/pages/DeviceApproved.tsx"),
    ]),
  ]),
]);
