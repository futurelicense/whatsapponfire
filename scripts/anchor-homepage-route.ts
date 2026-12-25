import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Nitro } from "nitro/types";

/**
 * This nitro version writes the cached homepage's Vercel route as `(?<__isr_route>/)`, with no
 * anchors, so it could match every path. Newer versions anchor it; do the same here. Fails the
 * build if the route is not found, so a nitro upgrade cannot silently bring the problem back.
 */
export const anchorHomepageRoute = {
  // A module rather than a plain hook: it must run after the Vercel preset writes config.json.
  setup(nitro: Nitro) {
    nitro.hooks.hook("compiled", async () => {
      if (nitro.options.preset !== "vercel") return;
      const file = join(nitro.options.output.dir, "config.json");
      const config = JSON.parse(await readFile(file, "utf8")) as {
        routes: Array<{ src?: string; dest?: string }>;
      };
      const route = config.routes.find((r) => r.dest?.startsWith("/index-isr"));
      if (!route) throw new Error("Homepage cache route not found in the Vercel build output.");
      route.src = "^(?<__isr_route>/)$";
      await writeFile(file, JSON.stringify(config, null, 2));
    });
  },
};
