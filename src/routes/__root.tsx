import { createRootRoute, HeadContent, Link, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Shell } from "@/components/Shell";
import { UiProvider } from "@/components/ui-provider";
import { BRAND } from "@/lib/catalog";
import { getPaymentMode } from "@/lib/payments";
import appCss from "../styles.css?url";
import mobileCss from "../mobile.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" },
      { name: "theme-color", content: "#0a0c0b" },
      { name: "apple-mobile-web-app-title", content: "OnFire" },
      { title: `${BRAND.full} | Create. Distribute. Convert.` },
      { name: "description", content: "A marketplace for WhatsApp advertising, creator content and consent-based audience growth." },
    ],
    links: [{ rel: "stylesheet", href: appCss }, { rel: "stylesheet", href: mobileCss }, { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }, { rel: "manifest", href: "/manifest.webmanifest" }, { rel: "apple-touch-icon", href: "/apple-touch-icon.png" }],
  }),
  loader: () => getPaymentMode(),
  staleTime: Infinity,
  shellComponent: Document,
  component: () => <UiProvider><Shell><Outlet /></Shell></UiProvider>,
  notFoundComponent: () => (
    <div className="card empty">
      <h2>Page not found</h2>
      <p>That page doesn’t exist or has moved.</p>
      <div className="actions centered"><Link className="button primary" to="/">Back home</Link></div>
    </div>
  ),
});

function Document({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head><HeadContent /></head>
      <body>{children}<Scripts /></body>
    </html>
  );
}
