import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** 启用 React 支持，并将开发环境的 `/api` 请求代理到本地 Server。 */
export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:3000",
    },
  },
});
