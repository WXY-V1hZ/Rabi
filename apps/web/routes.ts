import { index, layout, rootRoute, route } from "@tanstack/virtual-file-routes";

export const routes = rootRoute("routes/root.ts", [
  index("routes/home.tsx"),
  route("/login", "features/auth/pages/Login.tsx"),
  layout("authenticated", "features/auth/authenticated.ts", [
    route("/device/auth", [
      index("features/device/pages/DeviceAuth.tsx"),
      route("/approved", "features/device/pages/DeviceApproved.tsx"),
    ]),
  ]),
]);
