import { createFileRoute, redirect } from "@tanstack/react-router";

/** The old address of WhatsApp Ads, kept for links already shared. */
export const Route = createFileRoute("/shoutouts")({
  beforeLoad: ({ search }) => { throw redirect({ to: "/whatsapp-ads", search, replace: true }); },
});
