import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  base: "./",
  plugins: [react(), {
    name: "desktop-development-csp",
    apply: "serve",
    transformIndexHtml(html) {
      return html.replace("connect-src 'none'", "script-src 'self' 'unsafe-inline'; connect-src 'self' ws://127.0.0.1:5174");
    },
  }],
  server: { host: "127.0.0.1", port: 5174, strictPort: true },
  build: {
    outDir: "../desktop/renderer",
    emptyOutDir: true,
    rollupOptions: { input: "desktop.html" },
  },
});
