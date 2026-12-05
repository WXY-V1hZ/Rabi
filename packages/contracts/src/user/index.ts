import { HttpApi } from "effect/http-api";
import { Device } from "./device.ts";

export const UserApi = HttpApi.make("UserApi").add(Device).prefix("/api/user");
