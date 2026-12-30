import { fileURLToPath } from "node:url";
import { build, preview } from "vite";

export async function openPreview(outDir: string, target: string, provider: string) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const config = { root, logLevel: "error" as const, build: { outDir } };
  await build(config);
  return preview({
    ...config,
    preview: {
      host: "127.0.0.1",
      port: 0,
      proxy: {
        "/api": {
          target,
          ws: true,
          configure(proxy) {
            proxy.on("proxyRes", (response) => {
              const location = response.headers.location;
              if (location?.startsWith("https://github.com/login/oauth/authorize?")) {
                response.headers.location = location.replace("https://github.com", provider);
              }
            });
          },
        },
      },
    },
  });
}
