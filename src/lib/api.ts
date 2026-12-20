/** Every change the app can make. Each one is a database function that checks the rules itself. */
import type { RoomId } from "./catalog";
import type { ApplicationStatus, Brief, Campaign, ContactPackage, ItemStatus, Package, PayoutStatus, Quest, QuestResult, Repost, Role, Round, Selection, Settings } from "./domain";
import { reload, type Table } from "./store";
import { supabase } from "./supabase";

/** An error whose message was written for the user. */
export class UserError extends Error {}

async function call<T = void>(fn: string, args: Record<string, unknown>, changes: Table[]): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    // P0001 is a rule speaking. Prices or listings may have moved under the user, so refresh those too.
    if (error.code === "P0001") { await reload([...new Set<Table>([...changes, "partners", "packages", "settings", "contact_packages"])]).catch(() => {}); throw new UserError(error.message); }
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

/** Opens a paid list. This uses up the buyer's one copy. */
export const copyContacts = (item: string) => call<string[]>("copy_contacts", { p_item: item }, ["contact_access", "order_items"]);
export const requestContactsAgain = (item: string, note: string) => call("request_contacts_again", { p_item: item, p_note: note }, ["contact_access"]);

/* ---------- Reposts ---------- */

export type CampaignInput = Pick<Campaign, "title" | "caption" | "asset" | "offer" | "nextUrl" | "fee" | "slots" | "bonus" | "maxSignups">;
/** Returns the order to pay for. */
export const createCampaign = (c: CampaignInput & { brand: string; email: string }, expectedTotal: number) =>
  call<string>("create_repost_campaign", { p: c, p_expected_total: expectedTotal }, ["orders", "order_items", "repost_campaigns"]);
export const applyAsReposter = (channels: string, audience: number) => call("apply_as_reposter", { p_channels: channels, p_audience: audience }, ["reposters"]);
export const joinRepost = (campaign: string) => call("join_repost", { p_campaign: campaign }, ["reposts", "repost_campaigns"]);
export const submitRepostProof = (repost: string, path: string, views: number, note: string) =>
  call("submit_repost_proof", { p_repost: repost, p_path: path, p_views: views, p_note: note }, ["reposts"]);
export const markAction = (prospect: string, done: boolean) => call("mark_action", { p_prospect: prospect, p_done: done }, ["prospects", "reposts"]);
export const trackClick = (code: string, visitor: string) => call<"closed" | "own" | "clicked" | "signed up">("track_click", { p_code: code, p_visitor: visitor }, []);
/** Returns the page to send them to next, or "". */
export const signUpProspect = (code: string, visitor: string, p: { name: string; phone: string; email: string; consent: boolean }) =>
  call<string>("sign_up_prospect", { p_code: code, p_visitor: visitor, p_name: p.name, p_phone: p.phone, p_email: p.email, p_consent: p.consent }, []);

export interface ApplicationInput {
  role: Role; name: string; city: string; niche: string; contacts: number; views: number; base: number; rates: Record<string, number>; portfolio: string;
}
export const applyAsPartner = (input: ApplicationInput) => call("apply_as_partner", { p: input }, ["partners"]);
export const startJob = (item: string) => call("start_job", { p_item: item }, ["order_items"]);
export const submitProof = (item: string, url: string, note: string) => call("submit_proof", { p_item: item, p_url: url, p_note: note }, ["order_items"]);
export const requestPayout = (amount: number, source: "work" | "whatsappers" = "work") => call("request_payout", { p_amount: amount, p_source: source }, ["payouts"]);

/* ---------- WhatsAppers ---------- */

export const joinWhatsappers = () => call("join_whatsappers", {}, ["whatsappers"]);
export const trackInvite = (code: string, visitor: string) => call<"closed" | "own" | "clicked">("track_invite", { p_code: code, p_visitor: visitor }, []);
export const setMyPhoto = (path: string | null) => call("set_my_photo", { p_path: path }, ["profiles", "whatsapper_board", "messages"]);

export const joinQuest = (quest: string) => call("join_quest", { p_quest: quest }, ["quests", "quest_entries", "whatsappers"]);
export const leaveQuest = (entry: string) => call("leave_quest", { p_entry: entry }, ["quests", "quest_entries"]);
export const trackQuest = (code: string, visitor: string) => call<"closed" | "own" | "clicked">("track_quest", { p_code: code, p_visitor: visitor }, []);
/** Returns the page where they finish, or "". */
export const questSignUp = (code: string, visitor: string, c: { name: string; phone: string; request: string; time: string | null; consent: boolean }) =>
  call<string>("quest_sign_up", { p_code: code, p_visitor: visitor, p_name: c.name, p_phone: c.phone, p_request: c.request, p_time: c.time, p_consent: c.consent }, []);

export const setNick = (nick: string) => call("set_nick", { p_nick: nick }, ["profiles"]);
export const postMessage = (room: RoomId, text: string) => call("post_message", { p_room: room, p_body: text }, ["messages"]);
export const postGuestMessage = (room: RoomId, guest: string, name: string, text: string) => call("post_guest_message", { p_room: room, p_guest: guest, p_name: name, p_body: text }, ["messages"]);
export const findNicks = (start: string) => call<string[]>("find_nicks", { p_start: start }, []);
export const seeMentions = (room: RoomId) => call("see_mentions", { p_room: room }, ["mentions"]);
export const reportMessage = (message: string) => call("report_message", { p_message: message }, ["reports"]);

export type PartnerInput = ApplicationInput & { tier: string; photoRate: number; videoRate: number };
/** Every admin change is also written to the activity log by the database. */
const adminCall = <T = void>(fn: string, args: Record<string, unknown>, changes: Table[]) => call<T>(fn, args, [...changes, "admin_log"]);
export const admin = {
  setItemStatus: (item: string, status: ItemStatus) => adminCall("admin_set_item_status", { p_item: item, p_status: status }, ["order_items"]),
  updateBrief: (item: string, brief: Brief) => adminCall("admin_update_brief", { p_item: item, p_brief: brief }, ["order_items"]),
  deleteOrder: (order: string) => adminCall("admin_delete_order", { p_order: order }, ["orders", "order_items"]),

  setPartnerStatus: (partner: string, status: ApplicationStatus) => adminCall("admin_set_partner_status", { p_partner: partner, p_status: status }, ["partners"]),
  savePartner: (id: string | null, input: PartnerInput) => adminCall<string>("admin_save_partner", { p_id: id, p: input }, ["partners"]),
  setPartnerPhoto: (partner: string, path: string | null) => adminCall("admin_set_partner_photo", { p_partner: partner, p_path: path }, ["partners"]),
  deletePartner: (partner: string) => adminCall("admin_delete_partner", { p_partner: partner }, ["partners"]),

  updateUser: (user: string, u: { name: string; mobile: string; state: string; nick: string; role: string }) =>
    adminCall("admin_update_user", { p_user: user, p_name: u.name, p_mobile: u.mobile, p_state: u.state, p_nick: u.nick, p_role: u.role }, ["profiles"]),
  setSuspended: (user: string, suspended: boolean) => adminCall("admin_set_suspended", { p_user: user, p_suspended: suspended }, ["profiles", "partners"]),
  deleteUser: (user: string) => adminCall("admin_delete_user", { p_user: user }, ["profiles", "partners", "orders", "messages"]),

  saveRound: (id: string | null, r: Pick<Round, "name" | "pot" | "reward" | "minOrder"> & { endsAt: string }) => adminCall("admin_save_round", { p_id: id, p: r }, ["affiliate_rounds", "whatsapper_board"]),
  closeRound: (id: string) => adminCall("admin_close_round", { p_id: id }, ["affiliate_rounds", "whatsapper_board"]),
  decideReferrals: (ids: string[], approve: boolean, note = "") => adminCall("admin_decide_referrals", { p_ids: ids, p_approve: approve, p_note: note }, ["referrals", "whatsapper_board"]),
  reverseReferral: (id: string, note: string) => adminCall("admin_reverse_referral", { p_id: id, p_note: note }, ["referrals", "whatsapper_board"]),
  removeUserPhoto: (user: string) => adminCall("admin_remove_user_photo", { p_user: user }, ["profiles", "whatsapper_board", "messages"]),

  saveQuest: (id: string | null, q: Omit<Quest, "id" | "joined" | "status" | "createdAt" | "endsAt"> & { endsAt: string }) => adminCall<string>("admin_save_quest", { p_id: id, p: q }, ["quests"]),
  setQuestStatus: (id: string, status: "Live" | "Ended") => adminCall("admin_set_quest_status", { p_id: id, p_status: status }, ["quests"]),
  deleteQuest: (id: string) => adminCall("admin_delete_quest", { p_id: id }, ["quests", "quest_times"]),
  addQuestTimes: (quest: string, times: string[], capacity: number) => adminCall<number>("admin_add_quest_times", { p_quest: quest, p_times: times, p_capacity: capacity }, ["quest_times"]),
  removeQuestTime: (time: string) => adminCall("admin_remove_quest_time", { p_time: time }, ["quest_times"]),
  moveBooking: (result: string, time: string) => adminCall("admin_move_booking", { p_result: result, p_time: time }, ["quest_results"]),
  decideQuestResults: (ids: string[], status: QuestResult["status"], note = "") => adminCall("admin_decide_quest_results", { p_ids: ids, p_status: status, p_note: note }, ["quest_results"]),

  setReposterStatus: (user: string, status: ApplicationStatus) => adminCall("admin_set_reposter_status", { p_user: user, p_status: status }, ["reposters"]),
  updateCampaign: (id: string, c: CampaignInput) => adminCall("admin_update_campaign", { p_campaign: id, p: c }, ["repost_campaigns"]),
  launchCampaign: (id: string) => adminCall("admin_launch_campaign", { p_campaign: id }, ["repost_campaigns", "order_items"]),
  decideRepost: (id: string, status: Repost["status"], note: string) => adminCall("admin_decide_repost", { p_repost: id, p_status: status, p_note: note }, ["reposts", "repost_campaigns"]),
  decideBonuses: (prospects: string[], approve: boolean) => adminCall("admin_decide_bonuses", { p_prospects: prospects, p_approve: approve }, ["prospects", "reposts"]),

  saveContactPackage: (id: string | null, p: Omit<ContactPackage, "id" | "available" | "loaded"> & { available: number | null }) => adminCall<string>("admin_save_contact_package", { p_id: id, p }, ["contact_packages"]),
  deleteContactPackage: (id: string) => adminCall("admin_delete_contact_package", { p_id: id }, ["contact_packages"]),
  addContacts: (id: string, numbers: string[]) => adminCall<{ added: number; repeated: number; invalid: number }>("admin_add_contacts", { p_package: id, p_numbers: numbers }, ["contact_packages", "contact_access"]),
  clearContacts: (id: string) => adminCall("admin_clear_contacts", { p_package: id }, ["contact_packages"]),
  removeContact: (phone: string) => adminCall<number>("admin_remove_contact", { p_phone: phone }, ["contact_packages"]),
  decideCopy: (item: string, allow: boolean) => adminCall("admin_decide_copy", { p_item: item, p_allow: allow }, ["contact_access"]),

  savePackage: (id: string | null, p: Omit<Package, "id">) => adminCall("admin_save_package", { p_id: id, p }, ["packages"]),
  deletePackage: (id: string) => adminCall("admin_delete_package", { p_id: id }, ["packages"]),
  saveSettings: (s: Omit<Settings, "mutedRooms">) => adminCall("admin_save_settings", { p: s }, ["settings"]),

  setPayoutStatus: (payout: string, status: PayoutStatus, transferReference?: string) =>
    adminCall("admin_set_payout_status", { p_payout: payout, p_status: status, p_transfer_reference: transferReference ?? null }, ["payouts", "whatsapper_board"]),
  markRefunded: (refund: string, note: string) => adminCall("admin_mark_refunded", { p_refund: refund, p_note: note }, ["refunds"]),

  announce: (room: RoomId, text: string) => adminCall("admin_announce", { p_room: room, p_body: text }, ["messages"]),
  setHidden: (message: string, hidden: boolean) => adminCall("admin_set_hidden", { p_message: message, p_hidden: hidden }, ["messages"]),
  blockGuest: (message: string) => adminCall("admin_block_guest", { p_message: message }, ["messages"]),
  deleteMessage: (message: string) => adminCall("admin_delete_message", { p_message: message }, ["messages", "reports"]),
  dismissReports: (message: string) => adminCall("admin_dismiss_reports", { p_message: message }, ["reports"]),
  setMuted: (room: RoomId, muted: boolean) => adminCall("admin_set_muted", { p_room: room, p_muted: muted }, ["settings"]),
};
