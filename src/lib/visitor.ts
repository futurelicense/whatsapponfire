import { supabase } from "./supabase";

let memory = "";
/** A random ID for this browser, so a prospect is counted once and a chat guest can be limited. */
export function visitor(): string {
  try {
    const known = localStorage.getItem("wof_visitor");
    if (known) return known;
    memory ||= crypto.randomUUID();
    localStorage.setItem("wof_visitor", memory);
  } catch { memory ||= crypto.randomUUID(); /* Storage blocked: remembered until reload. */ }
  return memory;
}

/** Counts this browser once among visitors who confirmed they're 18 or older. If it fails, the next visit tries again. */
export async function countVisitor() {
  try {
    if (localStorage.getItem("wof_counted")) return;
    const { error } = await supabase.rpc("confirm_age", { p_visitor: visitor() });
    if (!error) localStorage.setItem("wof_counted", "yes");
  } catch { /* Storage blocked: not counted, or every reload would count again. */ }
}

const INVITE = "wof_invite", MONTH = 30 * 24 * 3600_000;
/** The WhatsApper whose link this browser opened first in the last 30 days, or "". */
export function invitedBy(): string {
  try {
    const [code, at] = (localStorage.getItem(INVITE) ?? "").split(" ");
    return code && Date.now() - Number(at) < MONTH ? code : "";
  } catch { return ""; }
}
export function rememberInvite(code: string) {
  try { if (!invitedBy()) localStorage.setItem(INVITE, `${code.toLowerCase()} ${Date.now()}`); } catch { /* Storage blocked: this invite can't be credited. */ }
}
