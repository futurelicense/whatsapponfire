/** Every change the app can make. Each one is a database function that checks the rules itself. */
import type { RoomId } from "./catalog";
import type { ApplicationStatus, Brief, ItemStatus, Package, PayoutStatus, Role, Selection, Settings } from "./domain";
import { reload, type Table } from "./store";
import { supabase } from "./supabase";

/** An error whose message was written for the user. */
export class UserError extends Error {}

async function call<T = void>(fn: string, args: Record<string, unknown>, changes: Table[]): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    // P0001 is a rule speaking. Prices or listings may have moved under the user, so refresh those too.
    if (error.code === "P0001") { await reload([...new Set<Table>([...changes, "partners", "packages", "settings"])]).catch(() => {}); throw new UserError(error.message); }
    throw error;
  }
  // The change is saved. A failed refresh must not be reported as a failed change.
  await reload(changes).catch(() => {});
  return data as T;
}

export const addToCart = (selection: Selection, brief: Brief) => call("add_to_cart", { p_selection: selection, p_brief: brief }, ["cart_lines"]);
export const removeFromCart = (line: string) => call("remove_from_cart", { p_line: line }, ["cart_lines"]);
export const checkout = (business: string, email: string, expectedTotal: number) =>
  call<string>("checkout", { p_business: business, p_email: email, p_expected_total: expectedTotal }, ["cart_lines", "orders", "order_items"]);

export const cancelOrder = (order: string) => call("cancel_order", { p_order: order }, ["order_items"]);

export interface ApplicationInput {
  role: Role; name: string; city: string; niche: string; contacts: number; views: number; base: number; rates: Record<string, number>; portfolio: string;
}
export const applyAsPartner = (input: ApplicationInput) => call("apply_as_partner", { p: input }, ["partners"]);
export const startJob = (item: string) => call("start_job", { p_item: item }, ["order_items"]);
export const submitProof = (item: string, url: string, note: string) => call("submit_proof", { p_item: item, p_url: url, p_note: note }, ["order_items"]);
export const requestPayout = (amount: number) => call("request_payout", { p_amount: amount }, ["payouts"]);

export const setNick = (nick: string) => call("set_nick", { p_nick: nick }, ["profiles"]);
export const postMessage = (room: RoomId, text: string) => call("post_message", { p_room: room, p_body: text }, ["messages"]);
export const reportMessage = (message: string) => call("report_message", { p_message: message }, ["reports"]);

export type PartnerInput = ApplicationInput & { tier: string };
/** Every admin change is also written to the activity log by the database. */
const adminCall = <T = void>(fn: string, args: Record<string, unknown>, changes: Table[]) => call<T>(fn, args, [...changes, "admin_log"]);
export const admin = {
  setItemStatus: (item: string, status: ItemStatus) => adminCall("admin_set_item_status", { p_item: item, p_status: status }, ["order_items"]),
  updateBrief: (item: string, brief: Brief) => adminCall("admin_update_brief", { p_item: item, p_brief: brief }, ["order_items"]),
  deleteOrder: (order: string) => adminCall("admin_delete_order", { p_order: order }, ["orders", "order_items"]),

  setPartnerStatus: (partner: string, status: ApplicationStatus) => adminCall("admin_set_partner_status", { p_partner: partner, p_status: status }, ["partners"]),
  savePartner: (id: string | null, input: PartnerInput) => adminCall("admin_save_partner", { p_id: id, p: input }, ["partners"]),
  deletePartner: (partner: string) => adminCall("admin_delete_partner", { p_partner: partner }, ["partners"]),

  updateUser: (user: string, u: { name: string; mobile: string; state: string; nick: string; role: string }) =>
    adminCall("admin_update_user", { p_user: user, p_name: u.name, p_mobile: u.mobile, p_state: u.state, p_nick: u.nick, p_role: u.role }, ["profiles"]),
  setSuspended: (user: string, suspended: boolean) => adminCall("admin_set_suspended", { p_user: user, p_suspended: suspended }, ["profiles", "partners"]),
  deleteUser: (user: string) => adminCall("admin_delete_user", { p_user: user }, ["profiles", "partners", "orders", "messages"]),

  savePackage: (id: string | null, p: Omit<Package, "id">) => adminCall("admin_save_package", { p_id: id, p }, ["packages"]),
  deletePackage: (id: string) => adminCall("admin_delete_package", { p_id: id }, ["packages"]),
  saveSettings: (s: Omit<Settings, "mutedRooms">) => adminCall("admin_save_settings", { p: s }, ["settings"]),

  setPayoutStatus: (payout: string, status: PayoutStatus, transferReference?: string) =>
    adminCall("admin_set_payout_status", { p_payout: payout, p_status: status, p_transfer_reference: transferReference ?? null }, ["payouts"]),
  markRefunded: (refund: string, note: string) => adminCall("admin_mark_refunded", { p_refund: refund, p_note: note }, ["refunds"]),

  announce: (room: RoomId, text: string) => adminCall("admin_announce", { p_room: room, p_body: text }, ["messages"]),
  setHidden: (message: string, hidden: boolean) => adminCall("admin_set_hidden", { p_message: message, p_hidden: hidden }, ["messages"]),
  deleteMessage: (message: string) => adminCall("admin_delete_message", { p_message: message }, ["messages", "reports"]),
  dismissReports: (message: string) => adminCall("admin_dismiss_reports", { p_message: message }, ["reports"]),
  setMuted: (room: RoomId, muted: boolean) => adminCall("admin_set_muted", { p_room: room, p_muted: muted }, ["settings"]),
};
