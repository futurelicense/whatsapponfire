import { useState } from "react";
import { copyContacts, requestContactsAgain } from "@/lib/api";
import type { OrderItem } from "@/lib/domain";
import { count, date } from "@/lib/format";
import { useStore } from "@/lib/store";
import { Modal } from "./ui";
import { useUi } from "./ui-provider";

/** A buyer's paid contacts. The list opens once; after that an admin has to allow it. */
export function ContactList({ item }: { item: OrderItem }) {
  const { run, busy, toast } = useUi();
  const access = useStore((s) => s.contactAccess.find((a) => a.itemId === item.id));
  const [list, setList] = useState<string | null>(null);
  const withLinks = item.detail.includes("valid link");
  if (!access) return null;

  async function open() {
    if (!window.confirm(`You can copy this list once. Have somewhere ready to paste it.\n\nOpen ${count(item.quantity ?? 0)} contacts now?`)) return;
    await run(async () => {
      const numbers = await copyContacts(item.id);
      setList(numbers.map((n) => (withLinks ? `+${n}\thttps://wa.me/${n}` : `+${n}`)).join("\n"));
    });
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(list!);
      setList(null);
      toast(`${count(item.quantity ?? 0)} contacts copied. Paste them somewhere safe now.`);
    } catch {
      toast("Your browser blocked copying. Select the list and copy it yourself before closing.");
    }
  }
  async function ask() {
    const note = window.prompt("Why do you need this list again? Our team will review your request.");
    if (note !== null) await run(() => requestContactsAgain(item.id, note), "Request sent");
  }
  return (
    <div className="rowactions">
      {access.ready < (item.quantity ?? 0) ? <p className="meta">We’re completing your list: {count(access.ready)} of {count(item.quantity ?? 0)} ready.</p>
        : access.copiesLeft > 0 ? <button className="button primary small" disabled={busy} onClick={() => void open()}>Copy my contacts</button>
        : access.requestedAt ? <p className="meta">Waiting for our team to allow another copy.</p>
        : (
          <>
            <p className="meta">{access.declined ? "Your request wasn’t approved." : `Copied ${access.lastCopiedAt ? date(access.lastCopiedAt) : ""}.`}</p>
            <button className="button outline small" disabled={busy} onClick={() => void ask()}>Request another copy</button>
          </>
        )}
      {list !== null && (
        <Modal label="Your contacts" onClose={() => { if (window.confirm("Close without copying? You’ll need permission to open this list again.")) setList(null); }}>
          <h2>Your contacts</h2>
          <p>Copy them now. This list closes once it’s copied.</p>
          <label className="field">{count(item.quantity ?? 0)} contacts<textarea className="contactlist" readOnly value={list} onFocus={(e) => e.target.select()} /></label>
          <button className="button primary wide" onClick={() => void copy()}>Copy all and close</button>
        </Modal>
      )}
    </div>
  );
}
