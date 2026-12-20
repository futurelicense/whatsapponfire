/** Stable mobile destinations, including the pages that belong to each tab. */
export const APP_TABS = [
  { to: "/", label: "Home", id: "home" },
  { to: "/explore", label: "Explore", id: "explore" },
  { to: "/earn", label: "Earn", id: "earn" },
  { to: "/chat", label: "Chat", id: "chat" },
  { to: "/account", label: "Account", id: "account" },
] as const;
export function appTab(path: string): typeof APP_TABS[number]["id"] {
  if (["/explore", "/whatsapp-ads", "/shoutouts", "/creators", "/audience", "/fire", "/repost", "/checkout"].includes(path)) return "explore";
  if (["/earn", "/apply", "/whatsappers", "/quests", "/reposter"].includes(path)) return "earn";
  if (path === "/chat") return "chat";
  if (["/account", "/dashboard", "/earnings", "/admin", "/reset", "/payment", "/privacy"].includes(path) || path.startsWith("/campaign/")) return "account";
  return "home";
}
export const APP_TITLES: Record<string, string> = {
  "/explore": "Explore", "/earn": "Earn", "/chat": "Fire Lounge", "/account": "Account",
  "/whatsapp-ads": "WhatsApp Ads", "/creators": "UGC creators", "/audience": "WhatsApp contacts", "/fire": "Fire campaigns",
  "/repost": "Repost campaigns", "/checkout": "Your cart", "/dashboard": "My campaigns", "/earnings": "Jobs & earnings",
  "/whatsappers": "WhatsAppers", "/quests": "Quests", "/reposter": "Reposter hub", "/apply": "Become a partner",
  "/admin": "Admin console", "/privacy": "Privacy & consent", "/reset": "Reset password", "/payment": "Payment",
};
