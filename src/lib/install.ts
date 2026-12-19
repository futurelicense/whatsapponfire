import { useSyncExternalStore } from "react";

interface InstallPrompt extends Event { prompt(): Promise<unknown> }
let prompt: InstallPrompt | null = null;
const listeners = new Set<() => void>();
const set = (next: InstallPrompt | null) => { prompt = next; listeners.forEach((notify) => notify()); };
// Browsers offer this once, early, so it's caught as soon as the app loads.
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); set(e as InstallPrompt); });
  window.addEventListener("appinstalled", () => set(null));
}
const subscribe = (notify: () => void) => { listeners.add(notify); return () => void listeners.delete(notify); };
const read = () => {
  if (prompt) return "prompt";
  // iPhones never offer a prompt: people add the app from the Share menu. iPads report themselves as Macs.
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return apple && !matchMedia("(display-mode: standalone)").matches ? "manual" : null;
};
/** How this browser can install the app, or null if it can't or already has. */
export const useInstall = () => useSyncExternalStore<"prompt" | "manual" | null>(subscribe, read, () => null);
export function install() { const p = prompt; set(null); void p?.prompt(); }

export function startServiceWorker() {
  if (import.meta.env.PROD && "serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => { /* The site works without it. */ });
}
