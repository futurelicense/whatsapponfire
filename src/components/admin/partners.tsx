import { useState, type FormEvent } from "react";
import { Avatar, DataTable, Modal, Row, SafeLink } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { admin } from "@/lib/api";
import { NICHES, STATES } from "@/lib/catalog";
import { adRate, APPLICATION_STATUSES, type Partner, type Role } from "@/lib/domain";
import { count, date, money } from "@/lib/format";
import { uploadPhoto, removePhoto } from "@/lib/images";
import { useStore } from "@/lib/store";
import { Choice, Field, Panel, StatusSelect, values } from "./shared";

export function Partners({ role }: { role: Role }) {
  const { run } = useUi();
  const noun = role === "influencer" ? "influencer" : "creator";
  // Waiting applications first.
  const rows = useStore((s) => s.partners.filter((p) => p.role === role).sort((a, b) => Number(b.status === "Pending review") - Number(a.status === "Pending review") || b.createdAt - a.createdAt));
  const accounts = useStore((s) => s.accounts);
  const settings = useStore((s) => s.settings);
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<Partner | "new" | null>(null);
  const open = rows.find((a) => a.id === openId);
  const source = (p: Partner) => (p.demo ? "Sample" : p.house ? "Added by admin" : accounts.find((a) => a.id === p.ownerId)?.name ?? "Deleted user");
  return (
    <Panel title="Profiles and applications" sub="Approved profiles are listed straight away. Rejecting removes the listing." action={<button className="button primary small" onClick={() => setForm("new")}>Add {noun}</button>}>
      <DataTable head={["Name", "Owner", "Location", "From", "Status", "Details"]} empty="No profiles yet." rows={rows.map((a) => ({
        key: a.id,
        cells: [a.name, source(a), a.city, money(role === "influencer" ? a.base : a.rates["45"]),
          <StatusSelect label={`Status of ${a.name}`} options={APPLICATION_STATUSES} value={a.status} onChange={(v) => void run(() => admin.setPartnerStatus(a.id, v), "Status updated")} />,
          <button className="button outline" aria-label={`Manage ${a.name}`} onClick={() => setOpenId(a.id)}>Manage</button>],
      }))} />
      {open && !form && (
        <Modal label="Profile details" onClose={() => setOpenId(null)}>
          <div className="profilehead"><Avatar id={open.id} name={open.name} photo={open.photo} /><h2>{open.name}</h2></div>
          <Row label="Owner">{source(open)}</Row>
          <Row label="Added">{date(open.createdAt)}</Row>
          <Row label="Location">{open.city}</Row>
          <Row label="Niche">{open.niche}</Row>
          {role === "influencer" ? (
            <><Row label="Contact base">{count(open.contacts)}</Row><Row label="Average views">{count(open.views)}</Row><Row label="Link only">{money(open.base)}</Row><Row label="Link + Photo">{money(adRate(open, "photo", settings))}</Row><Row label="Link + Video">{money(adRate(open, "video", settings))}</Row></>
          ) : (
            <><Row label="Tier">{open.tier}</Row><Row label="30–45 seconds">{money(open.rates["45"])}</Row><Row label="1 minute">{money(open.rates["60"])}</Row><Row label="2 minutes">{money(open.rates["120"])}</Row></>
          )}
          <Row label="Portfolio"><SafeLink url={open.portfolio} /></Row>
          <Row label="Status">{open.status}</Row>
          <div className="divider" />
          <button className="button outline wide" onClick={() => setForm(open)}>Edit</button>
          <button className="button danger wide" onClick={() => { if (window.confirm(`Delete ${open.name}? This can’t be undone.`)) void run(() => admin.deletePartner(open.id), "Profile deleted"); }}>Delete</button>
        </Modal>
      )}
      {form && <PartnerForm role={role} partner={form === "new" ? null : form} onClose={() => setForm(null)} />}
    </Panel>
  );
}

function PartnerForm({ role, partner: p, onClose }: { role: Role; partner: Partner | null; onClose: () => void }) {
  const { run, busy } = useUi();
  const influencer = role === "influencer";
  const settings = useStore((s) => s.settings);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = values(e.currentTarget);
    const file = (e.currentTarget.elements.namedItem("photo") as HTMLInputElement).files?.[0];
    const ok = await run(async () => {
      const id = await admin.savePartner(p?.id ?? null, {
      role, name: v.text("name"), city: v.text("city"), niche: v.text("niche"), tier: v.text("tier"), portfolio: v.text("portfolio"),
      contacts: v.number("contacts"), views: v.number("views"), base: v.number("base"), photoRate: v.number("photoRate"), videoRate: v.number("videoRate"), rates: { "45": v.number("r45"), "60": v.number("r60"), "120": v.number("r120") },
      });
      const dropped = v.checked("removePhoto");
      if (file) await admin.setPartnerPhoto(id, await uploadPhoto(id, file));
      else if (dropped) await admin.setPartnerPhoto(id, null);
      if ((file || dropped) && p?.photo) await removePhoto(p.photo);
    }, p ? "Profile saved" : "Profile added and listed");
    if (ok) onClose();
  }
  const amount = (label: string, name: string, value: number | undefined, min = 100) => <Field label={label} name={name} type="number" required min={min} step={1} defaultValue={value} />;
  return (
    <Modal label={p ? "Edit profile" : "Add profile"} onClose={onClose}>
      <h2>{p ? "Edit profile" : influencer ? "Add influencer" : "Add creator"}</h2>
      {!p && <p>You’ll manage this profile’s bookings yourself, as it isn’t linked to a member’s account.</p>}
      <form className="fields gap" onSubmit={save}>
        <Field label="Display name" name="name" required maxLength={40} defaultValue={p?.name} />
        <label className="field">Profile photo (optional)<input name="photo" type="file" accept="image/*" /></label>
        {p?.photo && <label className="check"><input type="checkbox" name="removePhoto" /> Remove the current photo</label>}
        <Choice label="Location" name="city" options={STATES} value={p?.city} />
        <Choice label="Niche" name="niche" options={NICHES} value={p?.niche} />
        {influencer ? (
          <>{amount("Contact base size", "contacts", p?.contacts, 1)}{amount("Average status views", "views", p?.views, 1)}{amount("Link only rate (₦)", "base", p?.base)}{amount("Link + Photo rate (₦)", "photoRate", p ? adRate(p, "photo", settings) : undefined)}{amount("Link + Video rate (₦)", "videoRate", p ? adRate(p, "video", settings) : undefined)}</>
        ) : (
          <><Field label="Tier" name="tier" maxLength={30} defaultValue={p?.tier ?? "New"} />{amount("30–45 sec video rate (₦)", "r45", p?.rates["45"])}{amount("1 minute video rate (₦)", "r60", p?.rates["60"])}{amount("2 minute video rate (₦)", "r120", p?.rates["120"])}</>
        )}
        <Field label="Portfolio URL (optional)" name="portfolio" type="url" defaultValue={p?.portfolio} />
        <button className="button primary" type="submit" disabled={busy}>{p ? "Save changes" : "Add and list"}</button>
      </form>
    </Modal>
  );
}
