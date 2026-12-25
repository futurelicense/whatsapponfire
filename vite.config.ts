import { existsSync } from "node:fs";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vitest/config";

import { anchorHomepageRoute } from "./scripts/anchor-homepage-route";

// Server-only settings (Paystack, payments key) for `npm run dev`. Hosts set their own environment.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const testing = Boolean(process.env.VITEST);
export default defineConfig({
  server: { port: 3000 },
  test: { testTimeout: 180_000, hookTimeout: 60_000 }, // Tests talk to a distant database.
  resolve: { tsconfigPaths: true },
  plugins: testing ? [] : [tanstackStart(), nitro({
    // The homepage is the same for every visitor: serve it from Vercel's cache
    // for 5 minutes (it includes the payment mode) instead of running a function per view.
    routeRules: { "/": { isr: { expiration: 300, allowQuery: [] } } },
    modules: [anchorHomepageRoute],
  }), viteReact()],
});
