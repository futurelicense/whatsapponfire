import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Chip, Modal, PageHead, pageTitle } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { ROOMS, type RoomId } from "@/lib/catalog";
import { postMessage, reportMessage, setNick } from "@/lib/api";
import { currentAccount } from "@/lib/domain";
import { oneOf, time } from "@/lib/format";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/chat")({
  validateSearch: (q: Record<string, unknown>): { room?: RoomId } => ({ room: oneOf(q.room, ROOMS.map((r) => r.id)) }),
  head: () => pageTitle("Public chat rooms"),
  component: Chat,
});

function Chat() {
  const { run, busy, signIn } = useUi();
  const { room: roomId = "general" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const room = ROOMS.find((r) => r.id === roomId)!;
  const account = useStore(currentAccount);
  const messages = useStore((s) => s.messages.filter((m) => m.room === roomId && !m.hidden));
  const reported = useStore((s) => new Set(s.reports.filter((r) => r.userId === s.userId).map((r) => r.messageId)));
  const muted = useStore((s) => s.settings.mutedRooms.includes(roomId));
  const rules = useStore((s) => s.settings.rules);
  const [text, setText] = useState("");
  const [naming, setNaming] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const members = [...new Set([...messages.map((m) => m.nick), ...(account ? [account.nick] : [])])];
  const go = (id: RoomId) => void navigate({ search: { room: id }, resetScroll: false });

  useEffect(() => { log.current?.scrollTo(0, log.current.scrollHeight); }, [roomId, messages.length]);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (await run(() => postMessage(roomId, text))) setText("");
  }
  const report = (id: string) => {
    const send = () => void run(() => reportMessage(id), "Message reported to moderation");
    if (account) send(); else signIn(send);
  };
  async function rename(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const nick = String(new FormData(e.currentTarget).get("nick")).trim();
    if (await run(() => setNick(nick), "Nickname saved")) setNaming(false);
  }

  return (
    <>
      <PageHead tag="Public chat rooms" title="The Fire Lounge.">A channel-based community for advertisers, WhatsApp Influencers and UGC creators.</PageHead>
      <div className="info adminnote">Everyone can read these rooms, so never share private details. {rules}</div>
      <div className="chat-shell">
        <aside className="channels" aria-label="Channels">
          <h3>Channels</h3>
          {ROOMS.map((r) => <button key={r.id} className={r.id === roomId ? "active" : ""} aria-pressed={r.id === roomId} onClick={() => go(r.id)}># {r.name}</button>)}
        </aside>
        <div className="chat-main">
          <div className="chat-channel-mobile">
            <select aria-label="Select channel" value={roomId} onChange={(e) => go(e.target.value as RoomId)}>{ROOMS.map((r) => <option key={r.id} value={r.id}># {r.name}</option>)}</select>
          </div>
          <div className="chat-topic"><h3># {room.name}</h3><p>{room.topic}</p></div>
          <div className="chatlog" ref={log} role="log" aria-live="polite" tabIndex={0} aria-label={`Messages in ${room.name}`}>
            {messages.map((m) => (
              <div className="message" key={m.id}>
                <span className="message-avatar" aria-hidden="true">{m.nick.slice(0, 2).toUpperCase()}</span>
                <div className="message-text">
                  <strong>{m.nick}</strong> {m.system && <Chip>Moderator</Chip>}<span className="time">{time(m.at)}</span>
                  <p>{m.text}</p>
                  {!m.system && m.userId !== account?.id && (
                    <button className="textbtn" disabled={reported.has(m.id)} aria-label={`Report message from ${m.nick}`} onClick={() => report(m.id)}>{reported.has(m.id) ? "Reported" : "Report"}</button>
                  )}
                </div>
              </div>
            ))}
            {!messages.length && <div className="empty"><p>No messages in this room yet.</p></div>}
          </div>
          {muted ? (
            <div className="chat-note">This room is temporarily muted by the moderator.</div>
          ) : account ? (
            <>
              <form className="chat-composer" onSubmit={send}>
                <input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} required autoComplete="off" aria-label="Message" placeholder={`Message #${room.name}`} />
                <button className="button primary" type="submit">Send</button>
              </form>
              <div className="chat-note">Posting as {account.nick} · <button className="textbtn" onClick={() => setNaming(true)}>Change nickname</button></div>
            </>
          ) : (
            <div className="chat-composer"><button className="button primary wide" onClick={() => signIn()}>Sign in to join the conversation</button></div>
          )}
        </div>
        <aside className="members" aria-label="In this room"><h3>In this room</h3>{members.map((n) => <div className="member" key={n}>{n}</div>)}</aside>
      </div>
      {naming && account && (
        <Modal label="Change nickname" onClose={() => setNaming(false)}>
          <h2>Choose a chat nickname</h2>
          <p>Use a display name, not your private contact details.</p>
          <form className="fields gap" onSubmit={rename}>
            <label className="field">Nickname<input required name="nick" minLength={2} maxLength={24} pattern="[A-Za-z0-9_]+" title="Letters, numbers and underscores" defaultValue={account.nick} /></label>
            <button className="button primary" type="submit" disabled={busy}>Save nickname</button>
          </form>
        </Modal>
      )}
    </>
  );
}
