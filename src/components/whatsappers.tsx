import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { setMyPhoto } from "@/lib/api";
import { level, type Account, type Board, type Leader } from "@/lib/domain";
import { count, money } from "@/lib/format";
import { removePhoto, uploadPhoto } from "@/lib/images";
import type { createArena } from "./arena";
import { Avatar, Modal, Row } from "./ui";
import { useUi } from "./ui-provider";

/** Days, hours, minutes and seconds left, or null once it's over. Starts empty so server and browser agree. */
export function Countdown({ to }: { to: number }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const s = now === null ? null : Math.max(0, Math.floor((to - now) / 1000));
  const parts = [["days", s === null ? null : Math.floor(s / 86400)], ["hrs", s === null ? null : Math.floor(s / 3600) % 24], ["min", s === null ? null : Math.floor(s / 60) % 60], ["sec", s === null ? null : s % 60]] as const;
  return <div className="countdown" role="timer" aria-label="Time left in this round">{parts.map(([name, n]) => <span key={name}><strong>{n === null ? "–" : String(n).padStart(2, "0")}</strong>{name}</span>)}</div>;
}

export function PotMeter({ round }: { round: NonNullable<Board["round"]> }) {
  const share = round.pot ? round.left / round.pot : 0;
  return (
    <div className="potmeter">
      <div className="potbar" role="img" aria-label={`${Math.round(share * 100)}% of the pot is left`}><span style={{ width: `${share * 100}%` }} /></div>
      <div className="summaryrow"><span>{money(round.left)} left</span><span>of {money(round.pot)}</span></div>
    </div>
  );
}

export const Badge = ({ total }: { total: number }) => { const l = level(total); return <span className={`levelbadge l${l.index}`}>{l.name}</span>; };

export function Leaderboard({ leaders, me, share }: { leaders: Leader[]; me: string | null; share: number }) {
  const host = useRef<HTMLDivElement>(null), arena = useRef<ReturnType<typeof createArena>>(undefined);
  const [state, setState] = useState<"loading" | "ready" | "off">("loading");
  const [picked, setPicked] = useState<string | null>(null);
  const latest = useRef({ leaders, me, share });
  latest.current = { leaders, me, share };
  const signature = JSON.stringify([leaders, me, share]);
  useEffect(() => {
    let gone = false;
    import("./arena").then(({ createArena }) => {
      if (gone || !host.current) return;
      arena.current = createArena(host.current, { still: matchMedia("(prefers-reduced-motion: reduce)").matches, onPick: (id) => { if (!id.startsWith("open-")) setPicked(id); } });
      arena.current.update(latest.current.leaders, latest.current.me, latest.current.share);
      setState("ready");
    }).catch((e) => { console.warn("3D leaderboard unavailable:", e); if (!gone) setState("off"); }); // No WebGL: the list below has everything.
    return () => { gone = true; arena.current?.dispose(); arena.current = undefined; };
  }, []);
  useEffect(() => { const x = latest.current; arena.current?.update(x.leaders, x.me, x.share); }, [signature]);
  const open = leaders.find((l) => l.id === picked), rank = leaders.findIndex((l) => l.id === picked) + 1;
  return (
    <>
      {state !== "off" && <div className="arena" ref={host}>{state === "loading" && <p className="meta" role="status">Lighting the stage…</p>}{state === "ready" && <p className="arenahint meta">Drag to look around. Tap a player for their card.</p>}</div>}
      {leaders.length > 0 && (
        <ol className="leaders" aria-label="Leaderboard">
          {leaders.map((l, i) => (
            <li key={l.id} className={`${l.id === me ? "mine" : ""} ${i < 3 ? `top t${i + 1}` : ""}`}>
              <button onClick={() => setPicked(l.id)} aria-label={`Place ${i + 1}, ${l.nick}, ${l.count} referrals`}>
                <span className="rank">{i + 1}</span><Avatar id={l.id} name={l.nick} photo={l.photo} />
                <span className="who"><strong>{l.nick}{l.id === me && " (you)"}</strong><Badge total={l.total} /></span>
                <span className="score"><strong>{count(l.count)}</strong><span>{money(l.earned)}</span></span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {open && (
        <Modal label={open.nick} onClose={() => setPicked(null)}>
          <div className="playercard"><Avatar id={open.id} name={open.nick} photo={open.photo} /><h2>{open.nick}</h2><Badge total={open.total} /></div>
          <Row label="Place">{rank}</Row>
          <Row label="Referrals here">{count(open.count)}</Row>
          <Row label="Earned here">{money(open.earned)}</Row>
          <Row label="All-time referrals">{count(open.total)}</Row>
        </Modal>
      )}
    </>
  );
}

export function PhotoPicker({ account }: { account: Account }) {
  const { run, busy } = useUi();
  // The old file goes only after the new one is in place.
  const tidy = async (old: string | null) => { if (old) await removePhoto(old).catch(() => {}); };
  function choose(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0], old = account.photo;
    e.target.value = "";
    if (file) void run(async () => { const path = await uploadPhoto(account.id, file); try { await setMyPhoto(path); } catch (error) { await tidy(path); throw error; } await tidy(old); }, "Profile picture updated");
  }
  return (
    <div className="photopicker">
      <Avatar id={account.id} name={account.name} photo={account.photo} />
      <div>
        <div className="rowactions">
          <label className={`button outline small ${busy ? "disabled" : ""}`}>{busy ? "Please wait…" : account.photo ? "Change picture" : "Add a picture"}<input type="file" accept="image/*" aria-label="Profile picture" disabled={busy} onChange={choose} /></label>
          {account.photo && <button className="button outline small" disabled={busy} onClick={() => { const old = account.photo; void run(async () => { await setMyPhoto(null); await tidy(old); }, "Profile picture removed"); }}>Remove</button>}
        </div>
        <p className="tiny">Public. Shown in chat and on the leaderboard.</p>
      </div>
    </div>
  );
}
