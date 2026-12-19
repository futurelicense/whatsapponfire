import { useSyncExternalStore } from "react";

// The age answer belongs to this browser, not to an account.
const KEY = "wof_age_confirmed";
let memory = false;
const listeners = new Set<() => void>();
const read = () => { try { return localStorage.getItem(KEY) === "yes"; } catch { return memory; } };
export function setAgeConfirmed(confirmed: boolean) {
  memory = confirmed;
  try { if (confirmed) localStorage.setItem(KEY, "yes"); else localStorage.removeItem(KEY); } catch { /* Storage blocked: remembered until reload. */ }
  listeners.forEach((notify) => notify());
}
function subscribe(notify: () => void) {
  listeners.add(notify);
  window.addEventListener("storage", notify);
  return () => { listeners.delete(notify); window.removeEventListener("storage", notify); };
}
/** null on the server and during hydration, when the answer isn't known. */
export const useAgeConfirmed = () => useSyncExternalStore<boolean | null>(subscribe, read, () => null);
