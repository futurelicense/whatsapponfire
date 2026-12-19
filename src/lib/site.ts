import { createServerFn } from "@tanstack/react-start";

/** The site's public address, or "" if SITE_URL isn't set. */
export const getSiteUrl = createServerFn({ method: "GET" }).handler(async () => (process.env.SITE_URL ?? "").replace(/\/$/, ""));
