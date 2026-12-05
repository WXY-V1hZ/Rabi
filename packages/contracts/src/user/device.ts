import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

const preview = HttpApiEndpoint.post("preview", "/preview", {});
const approve = HttpApiEndpoint.post("approve", "/approve", {});

export const Device = HttpApiGroup.make("device").add(preview, approve).prefix("/device");
