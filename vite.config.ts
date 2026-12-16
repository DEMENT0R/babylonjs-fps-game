import { defineConfig } from "vite";

// Relative base keeps the build portable for GitHub Pages project sites.
export default defineConfig({
  base: "./",
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 7000,
    sourcemap: false,
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
});
