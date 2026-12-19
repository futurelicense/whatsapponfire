import { useState, type FormEvent } from "react";
import { DataTable, Modal, StatusChip } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { admin } from "@/lib/api";
import { ROOMS, type RoomId } from "@/lib/catalog";
import type { Package } from "@/lib/domain";
import { money } from "@/lib/format";
import { useStore } from "@/lib/store";
import { Field, Panel, values } from "./shared";

export function Packages() {
  const { run, busy } = useUi();
  const packages = useStore((s) => s.packages);
  const [form, setForm] = useState<Package | "new" | null>(null);
  const p = form === "new" ? null : form;
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = values(e.currentTarget);
    const ok = await run(() => admin.savePackage(p?.id ?? null, {
      name: v.text("name"), price: v.number("price"), description: v.text("description"), items: v.text("items").split("\n").map((x) => x.trim()).filter(Boolean),
      recommended: v.checked("recommended"), active: v.checked("active"), position: v.number("position"),
    }), "Package saved");
    if (ok) setForm(null);
  }
  return (
    <Panel title="Fire Campaign packages" sub="Changes apply to new orders. Past orders keep what was bought." action={<button className="button primary small" onClick={() => setForm("new")}>Add package</button>}>
      <DataTable head={["Name", "Price", "Includes", "Status", "Action"]} empty="No packages yet." rows={packages.map((x) => ({
        key: x.id,
        cells: [x.recommended ? `${x.name} (recommended)` : x.name, money(x.price), `${x.items.length} item${x.items.length === 1 ? "" : "s"}`, <StatusChip status={x.active ? "Active" : "Hidden"} />,
          <div className="rowactions">
            <button className="button outline" aria-label={`Edit ${x.name}`} onClick={() => setForm(x)}>Edit</button>
            <button className="button outline" aria-label={`Delete ${x.name}`} disabled={busy} onClick={() => { if (window.confirm(`Delete the ${x.name} package?`)) void run(() => admin.deletePackage(x.id), "Package deleted"); }}>Delete</button>
          </div>],
      }))} />
      {form && (
        <Modal label="Package" onClose={() => setForm(null)}>
          <h2>{p ? `Edit ${p.name}` : "Add package"}</h2>
          <form className="fields gap" onSubmit={save}>
            <Field label="Name" name="name" required maxLength={40} defaultValue={p?.name} />
            <Field label="Price (₦)" name="price" type="number" required min={100} step={1} defaultValue={p?.price} />
            <Field label="Short description" name="description" maxLength={200} defaultValue={p?.description} />
            <label className="field">What’s included (one per line)<textarea name="items" required defaultValue={p?.items.join("\n")} /></label>
            <Field label="Position (1 shows first)" name="position" type="number" required min={0} step={1} defaultValue={p?.position ?? packages.length + 1} />
            <label className="check"><input type="checkbox" name="recommended" defaultChecked={p?.recommended} /> Show as recommended</label>
            <label className="check"><input type="checkbox" name="active" defaultChecked={p?.active ?? true} /> On sale</label>
            <button className="button primary" type="submit" disabled={busy}>Save package</button>
          </form>
        </Modal>
      )}
    </Panel>
  );
}

export function Moderation() {
  const { run, busy } = useUi();
  const s = useStore((x) => x);
  const reports = (id: string) => s.reports.filter((r) => r.messageId === id).length;
  const messages = [...s.messages].sort((a, b) => reports(b.id) - reports(a.id) || b.at - a.at);
  async function announce(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget, v = values(form);
    if (await run(() => admin.announce(v.text("room") as RoomId, v.text("body")), "Announcement posted")) form.reset();
  }
  return (
    <>
      <Panel title="Post an announcement" sub="Appears in chat from FireTeam with a Moderator badge.">
        <form className="fields gap" onSubmit={announce}>
          <label className="field">Room<select name="room">{ROOMS.map((r) => <option key={r.id} value={r.id}># {r.name}</option>)}</select></label>
          <label className="field">Message<textarea name="body" required maxLength={300} /></label>
          <button className="button primary" type="submit" disabled={busy}>Post</button>
        </form>
      </Panel>
      <Panel title="Rooms" sub="Nobody can post in a muted room except admins, through announcements.">
        {ROOMS.map((r) => {
          const muted = s.settings.mutedRooms.includes(r.id);
          return <div className="summaryrow" key={r.id}><span># {r.name}</span><button className="button outline small" disabled={busy} aria-label={`${muted ? "Unmute" : "Mute"} ${r.name}`} onClick={() => void run(() => admin.setMuted(r.id, !muted), "Room updated")}>{muted ? "Unmute" : "Mute"}</button></div>;
        })}
      </Panel>
      <Panel title="Messages" sub="The latest 300. Reported messages come first.">
        <DataTable head={["Room", "Nickname", "Message", "Reports", "Action"]} empty="No messages." rows={messages.map((m) => ({
          key: m.id,
          cells: [m.room, m.guest ? `${m.nick} (guest)` : m.nick, m.text, reports(m.id) || "None",
            <div className="rowactions">
              <button className="button outline" aria-label={`${m.hidden ? "Restore" : "Hide"} message from ${m.nick}`} onClick={() => void run(() => admin.setHidden(m.id, !m.hidden), m.hidden ? "Message restored" : "Message hidden")}>{m.hidden ? "Restore" : "Hide"}</button>
              <button className="button outline" aria-label={`Delete message from ${m.nick}`} onClick={() => { if (window.confirm("Delete this message for good?")) void run(() => admin.deleteMessage(m.id), "Message deleted"); }}>Delete</button>
              {m.guest && <button className="button outline" aria-label={`Block guest ${m.nick}`} onClick={() => { if (window.confirm(`Block ${m.nick} for 7 days and hide all their messages?`)) void run(() => admin.blockGuest(m.id), "Guest blocked"); }}>Block</button>}
              {reports(m.id) > 0 && <button className="button outline" onClick={() => void run(() => admin.dismissReports(m.id), "Report dismissed")}>Dismiss</button>}
            </div>],
        }))} />
      </Panel>
    </>
  );
}

export function SettingsForm() {
  const { run, busy } = useUi();
  const s = useStore((x) => x.settings);
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = values(e.currentTarget);
    void run(() => admin.saveSettings({
      support: v.text("support"), rules: v.text("rules"), influencerCommission: v.number("influencer"), ugcCommission: v.number("ugc"),
      photoExtra: v.number("photo"), videoExtra: v.number("video"), leadFileRate: v.number("file"), leadLinkRate: v.number("link"),
      repostCommission: v.number("repostCommission"), repostMinFee: v.number("repostFee"), repostMinBonus: v.number("repostBonus"), affiliateMinWithdrawal: v.number("affiliateMin"), guestChat: v.checked("guestChat"),
    }), "Settings saved");
  }
  const number = (label: string, name: string, value: number, min = 0, max?: number) => <Field label={label} name={name} type="number" required min={min} max={max} step={1} defaultValue={value} />;
  return (
    <Panel title="Prices and settings" sub="Changes apply to new orders. Existing orders keep the price and commission they were booked at.">
      <form key={JSON.stringify(s)} className="fields gap" onSubmit={save}>
        <div className="formrow">{number("Influencer commission (%)", "influencer", s.influencerCommission, 0, 100)}{number("UGC commission (%)", "ugc", s.ugcCommission, 0, 100)}</div>
        <div className="formrow">{number("WhatsApp Ads photo extra (₦)", "photo", s.photoExtra)}{number("WhatsApp Ads video extra (₦)", "video", s.videoExtra)}</div>
        <div className="formrow">{number("Usual price per contact, numbers (₦)", "file", s.leadFileRate, 2)}{number("Usual price per contact, with link (₦)", "link", s.leadLinkRate, 2)}</div>
        <div className="formrow">{number("Repost commission (%)", "repostCommission", s.repostCommission, 0, 100)}{number("Lowest repost fee (₦)", "repostFee", s.repostMinFee, 1)}</div>
        <div className="formrow">{number("Lowest sign-up bonus (₦)", "repostBonus", s.repostMinBonus)}{number("Smallest WhatsAppers withdrawal (₦)", "affiliateMin", s.affiliateMinWithdrawal, 1)}</div>
        <Field label="Support email (shown in the footer)" name="support" type="email" required defaultValue={s.support} />
        <label className="field">Community rules (shown in chat)<textarea name="rules" maxLength={500} defaultValue={s.rules} /></label>
        <label className="check"><input type="checkbox" name="guestChat" defaultChecked={s.guestChat} /> Let guests chat without an account (no links or tags)</label>
        <button className="button primary" type="submit" disabled={busy}>Save settings</button>
      </form>
    </Panel>
  );
}

export function Activity() {
  const log = useStore((s) => s.log);
  const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });
  return (
    <Panel title="Admin activity" sub="The latest 300 changes made in this console. Entries can’t be edited or deleted here.">
      <DataTable head={["When", "Admin", "Action", "Details"]} empty="Nothing yet." rows={log.map((l) => ({ key: String(l.id), cells: [when(l.createdAt), l.actor, l.action, l.target] }))} />
    </Panel>
  );
}
