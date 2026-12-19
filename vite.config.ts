import { existsSync } from "node:fs";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

// Server-only settings (Paystack, payments key) for `npm run dev`. Hosts set their own environment.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const testing = Boolean(process.env.VITEST);
export default defineConfig({
  server: { port: 3000 },
  resolve: { tsconfigPaths: true },
  plugins: testing ? [] : [tanstackStart(), nitro(), viteReact()],
});
