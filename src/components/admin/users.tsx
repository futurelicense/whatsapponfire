import { useState, type FormEvent } from "react";
import { Avatar, DataTable, Modal, Row, StatusChip } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { admin } from "@/lib/api";
import { STATES } from "@/lib/catalog";
import { normalizePhone } from "@/lib/domain";
import { removePhoto } from "@/lib/images";
import { useStore } from "@/lib/store";
import { Field, Panel, values } from "./shared";

export function Users() {
  const { run, busy } = useUi();
  const accounts = useStore((s) => s.accounts);
  const me = useStore((s) => s.userId);
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const open = accounts.find((a) => a.id === openId);
  const q = query.trim().toLowerCase();
  const rows = accounts.filter((a) => [a.name, a.email, a.mobile, a.nick].some((x) => x.toLowerCase().includes(q)));

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = values(e.currentTarget);
    if (await run(() => admin.updateUser(open!.id, { name: v.text("name"), mobile: normalizePhone(v.text("mobile")), state: v.text("state"), nick: v.text("nick"), role: open!.id === me ? "admin" : v.text("role") }), "User saved")) setOpenId(null);
  }
  return (
    <Panel title="User management" sub="People create their own accounts by signing up.">
      <label className="field gap">Search<input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, email, mobile or nickname" /></label>
      <DataTable head={["Name", "Email", "Mobile", "State", "Status", "Action"]} empty={accounts.length ? "No matching users." : "No accounts yet."} rows={rows.map((a) => ({
        key: a.id,
        cells: [a.role === "admin" ? `${a.name} (admin)` : a.name, a.email, a.mobile, a.state, <StatusChip status={a.suspended ? "Suspended" : "Active"} />,
          <button className="button outline" aria-label={`Manage ${a.name}`} onClick={() => setOpenId(a.id)}>Manage</button>],
      }))} />
      {open && (
        <Modal label="Manage user" onClose={() => setOpenId(null)}>
          <div className="profilehead"><Avatar id={open.id} name={open.name} photo={open.photo} /><h2>{open.name}</h2></div>
          {open.photo && <button className="button outline small" disabled={busy} onClick={() => { const old = open.photo!; void run(async () => { await admin.removeUserPhoto(open.id); await removePhoto(old); }, "Picture removed"); }}>Remove profile picture</button>}
          <Row label="Email">{open.email}</Row>
          <form className="fields gap" onSubmit={save}>
            <Field label="Name" name="name" required maxLength={80} defaultValue={open.name} />
            <Field label="Mobile number" name="mobile" type="tel" maxLength={20} defaultValue={open.mobile} />
            <label className="field">State<select name="state" defaultValue={open.state}><option value="">Not set</option>{STATES.map((x) => <option key={x}>{x}</option>)}</select></label>
            <Field label="Chat nickname" name="nick" required minLength={2} maxLength={24} pattern="[A-Za-z0-9_]+" defaultValue={open.nick} />
            {open.id !== me && <label className="field">Role<select name="role" defaultValue={open.role}><option value="member">Member</option><option value="admin">Admin: full access to this console</option></select></label>}
            <button className="button primary" type="submit" disabled={busy}>Save changes</button>
          </form>
          {open.id !== me && (
            <>
              <div className="divider" />
              <button className="button outline wide" disabled={busy} onClick={() => void run(() => admin.setSuspended(open.id, !open.suspended), open.suspended ? "Account restored" : "Account suspended")}>{open.suspended ? "Restore account" : "Suspend account"}</button>
              <p className="tiny">Suspending signs them out and removes their listings.</p>
              <button className="button danger wide" disabled={busy} onClick={() => { if (window.confirm(`Permanently delete ${open.email}? Their past orders are kept without their name.`)) void run(() => admin.deleteUser(open.id), "User deleted"); }}>Delete account</button>
            </>
          )}
        </Modal>
      )}
    </Panel>
  );
}
