import { defineConfig } from "vite";

// The server version (server/index.ts) as one file without dependencies: dist/server/index.js
export default defineConfig({
  publicDir: false,
  ssr: { noExternal: true, target: "node" },
  build: { ssr: "server/index.ts", outDir: "dist/server", emptyOutDir: true, target: "node24", sourcemap: true },
});
