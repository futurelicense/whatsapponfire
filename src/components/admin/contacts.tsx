import { useState, type FormEvent } from "react";
import { DataTable, Modal, Row, StatusChip } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { admin, UserError } from "@/lib/api";
import { LEAD_CITIES, LEAD_INTERESTS } from "@/lib/catalog";
import { shortOrders, type ContactPackage } from "@/lib/domain";
import { count, date, money } from "@/lib/format";
import { useStore } from "@/lib/store";
import { Field, Panel, values } from "./shared";

/** Finds phone numbers in pasted text or a CSV, one per line, ignoring names and other columns. */
function findNumbers(text: string): string[] {
  return text.split(/\r?\n/).filter((line) => /\d/.test(line)).map((line) =>
    line.split(/[,;\t|"]/).map((cell) => cell.trim()).find((cell) => /^[+(]?[\d\s().-]+$/.test(cell) && cell.replace(/\D/g, "").length >= 10) ?? line.slice(0, 60));
}

export function ContactPackages() {
  const { run, busy, toast } = useUi();
  const packages = useStore((s) => s.contactPackages);
  const items = useStore((s) => s.items);
  const short = useStore(shortOrders);
  const access = useStore((s) => s.contactAccess);
  const settings = useStore((s) => s.settings);
  const [form, setForm] = useState<ContactPackage | "new" | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const p = form === "new" ? null : form, loading = packages.find((x) => x.id === loadingId);
  const sold = (id: string) => items.filter((i) => i.contactPackage === id && !["Awaiting payment", "Cancelled"].includes(i.status)).reduce((a, i) => a + (i.quantity ?? 0), 0);
  const missing = (id: string) => short.filter((i) => i.contactPackage === id).reduce((a, i) => a + (i.quantity ?? 0) - (access.find((x) => x.itemId === i.id)?.ready ?? 0), 0);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = values(e.currentTarget);
    let id = "";
    const ok = await run(async () => {
      id = await admin.saveContactPackage(p?.id ?? null, { city: v.text("city"), interest: v.text("interest"), rateFile: v.number("rateFile"), rateLink: v.number("rateLink"), minOrder: v.number("minOrder"), active: v.checked("active") });
    }, "Package saved");
    if (!ok) return;
    setForm(null);
    if (!p) setLoadingId(id); // A new package is empty, so go straight to adding numbers.
  }
  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget, file = (form.elements.namedItem("file") as HTMLInputElement).files?.[0];
    await run(async () => {
      const numbers = findNumbers(`${values(form).text("numbers")}\n${file ? await file.text() : ""}`);
      if (!numbers.length) throw new UserError("Paste some numbers or choose a file.");
      const total = { added: 0, repeated: 0, invalid: 0 };
      for (let i = 0; i < numbers.length; i += 5000) {
        const part = await admin.addContacts(loadingId!, numbers.slice(i, i + 5000));
        total.added += part.added; total.repeated += part.repeated; total.invalid += part.invalid;
      }
      toast(`Added ${count(total.added)}. Skipped ${count(total.repeated)} repeated and ${count(total.invalid)} invalid.`);
      setLoadingId(null);
    });
  }
  function removeOne() {
    const phone = window.prompt("Phone number to remove from all unsold lists:");
    if (phone) void run(() => admin.removeContact(phone), "Number removed");
  }
  return (
    <Panel title="Contact packages" sub="“Available” counts the unsold numbers you’ve loaded. Each number is sold once per package." action={<div className="rowactions"><button className="button outline small" disabled={busy} onClick={removeOne}>Remove a number</button><button className="button primary small" onClick={() => setForm("new")}>Add package</button></div>}>
      <DataTable head={["Location", "Interest", "Available", "Sold", "Per contact", "Smallest order", "Status", "Action"]} empty="No packages yet. Add one to start selling contacts." rows={packages.map((x) => {
        const name = `${x.city}, ${x.interest}`;
        return {
          key: x.id,
          cells: [x.city, x.interest, missing(x.id) ? `${count(x.available)} (${count(missing(x.id))} owed to buyers)` : count(x.available), count(sold(x.id)), `${money(x.rateFile)} / ${money(x.rateLink)} with link`, count(x.minOrder), <StatusChip status={x.active ? "Active" : "Hidden"} />,
            <div className="rowactions">
              <button className="button primary" aria-label={`Add numbers to ${name}`} onClick={() => setLoadingId(x.id)}>Add numbers</button>
              <button className="button outline" aria-label={`Edit ${name}`} onClick={() => setForm(x)}>Edit</button>
            </div>],
        };
      })} />
      {form && (
        <Modal label="Contact package" onClose={() => setForm(null)}>
          <h2>{p ? "Edit package" : "Add contact package"}</h2>
          <form className="fields gap" onSubmit={save}>
            <Field label="Target location" name="city" required maxLength={40} list="lead-cities" defaultValue={p?.city} />
            <datalist id="lead-cities">{LEAD_CITIES.map((c) => <option key={c} value={c} />)}</datalist>
            <Field label="Audience interest" name="interest" required maxLength={40} list="lead-interests" defaultValue={p?.interest} />
            <datalist id="lead-interests">{LEAD_INTERESTS.map((c) => <option key={c} value={c} />)}</datalist>
            <div className="formrow">
              <Field label="Price per number (₦)" name="rateFile" type="number" required min={2} step={1} defaultValue={p?.rateFile ?? settings.leadFileRate} />
              <Field label="Price per number with link (₦)" name="rateLink" type="number" required min={2} step={1} defaultValue={p?.rateLink ?? settings.leadLinkRate} />
            </div>
            <Field label="Smallest order" name="minOrder" type="number" required min={1} step={1} defaultValue={p?.minOrder ?? 50} />
            <label className="check"><input type="checkbox" name="active" defaultChecked={p?.active ?? true} /> On sale</label>
            <button className="button primary" type="submit" disabled={busy}>Save package</button>
          </form>
          {p && (
            <>
              <div className="divider" />
              {p.available > 0 && <button className="button danger wide" disabled={busy} onClick={() => { if (window.confirm(`Remove all ${count(p.available)} unsold numbers from this package?`)) void run(() => admin.clearContacts(p.id), "Unsold numbers removed").then((ok) => ok && setForm(null)); }}>Remove unsold numbers</button>}
              <button className="button danger wide" disabled={busy} onClick={() => { if (window.confirm("Delete this package and its unsold numbers?")) void run(() => admin.deleteContactPackage(p.id), "Package deleted").then((ok) => ok && setForm(null)); }}>Delete package</button>
            </>
          )}
        </Modal>
      )}
      {loading && (
        <Modal label="Add numbers" onClose={() => setLoadingId(null)}>
          <h2>Add numbers</h2>
          <p>{loading.city} · {loading.interest}. One number per line, as 0803…, 234… or +234…. Repeats are skipped.</p>
          <form className="fields gap" onSubmit={add}>
            <label className="field">Paste numbers<textarea name="numbers" placeholder={"08031234567\n+2348091234567"} /></label>
            <label className="field">Or choose a CSV or text file<input name="file" type="file" accept=".csv,.txt,text/csv,text/plain" /></label>
            <label className="check"><input type="checkbox" required /> These people agreed to be contacted by businesses about this interest.</label>
            <button className="button primary" type="submit" disabled={busy}>{busy ? "Adding…" : "Add numbers"}</button>
          </form>
        </Modal>
      )}
    </Panel>
  );
}

export function CopyRequests() {
  const { run, busy } = useUi();
  const requests = useStore((s) => s.contactAccess.filter((a) => a.requestedAt));
  const items = useStore((s) => s.items);
  if (!requests.length) return null;
  return (
    <Panel title="Requests to copy again" sub="Approving gives the buyer one more copy.">
      {requests.map((a) => {
        const item = items.find((i) => i.id === a.itemId);
        return (
          <div className="cartitem" key={a.itemId}>
            <Row label={`${item?.business} · ${item?.orderId}`}>{item?.detail}</Row>
            <p className="meta">“{a.requestNote}” · asked {date(a.requestedAt!)} · copied {a.copiesMade} time{a.copiesMade === 1 ? "" : "s"}</p>
            <div className="rowactions">
              <button className="button primary small" disabled={busy} aria-label={`Allow another copy for ${item?.business}`} onClick={() => void run(() => admin.decideCopy(a.itemId, true), "Copy allowed")}>Allow one more copy</button>
              <button className="button outline small" disabled={busy} aria-label={`Decline another copy for ${item?.business}`} onClick={() => void run(() => admin.decideCopy(a.itemId, false), "Request declined")}>Decline</button>
            </div>
          </div>
        );
      })}
    </Panel>
  );
}
