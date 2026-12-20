import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Composer, MessageText } from "@/components/chat";
import { Chip, Modal, PageHead, pageTitle } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { ROOMS, type RoomId } from "@/lib/catalog";
import { postGuestMessage, postMessage, reportMessage, seeMentions, setNick } from "@/lib/api";
import { currentAccount, unseenMentions } from "@/lib/domain";
import { photoUrl } from "@/lib/images";
import { oneOf, time } from "@/lib/format";
import { useStore } from "@/lib/store";
import { visitor } from "@/lib/visitor";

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
  const guests = useStore((s) => s.settings.guestChat);
  const tagged = useStore((s) => new Set(s.mentions.map((m) => m.messageId)));
  const unseen = useStore((s) => unseenMentions(s, roomId));
  const perRoom = useStore((s) => new Map(ROOMS.map((r) => [r.id, unseenMentions(s, r.id)])));
  const [guestName, setGuestName] = useState("");
  const [naming, setNaming] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [newMessages, setNewMessages] = useState(false);
  const members = [...new Set([...messages.map((m) => m.nick), ...(account ? [account.nick] : [])])];
  const go = (id: RoomId) => void navigate({ search: { room: id }, resetScroll: false });

  useEffect(() => { follow.current = true; setNewMessages(false); log.current?.scrollTo(0, log.current.scrollHeight); }, [roomId]);
  useEffect(() => {
    if (follow.current) log.current?.scrollTo(0, log.current.scrollHeight);
    else setNewMessages(true);
  }, [messages.length]);

  useEffect(() => { try { setGuestName(localStorage.getItem("wof_guest_name") ?? ""); } catch { /* Storage blocked: they type it again. */ } }, []);
  useEffect(() => { if (unseen) void seeMentions(roomId).catch(() => {}); }, [unseen, roomId]);

  const send = (text: string) => run(() => (account ? postMessage(roomId, text) : postGuestMessage(roomId, visitor(), guestName, text)));
  function joinAsGuest(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name")).trim();
    try { localStorage.setItem("wof_guest_name", name); } catch { /* Remembered until reload. */ }
    setGuestName(name);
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
      <details className="info chat-rules"><summary>Public room · Read the community guidelines</summary><p>Everyone can read these rooms, so never share private details. {rules}</p></details>
      <div className="chat-shell">
        <aside className="channels" aria-label="Channels">
          <h3>Channels</h3>
          {ROOMS.map((r) => <button key={r.id} className={r.id === roomId ? "active" : ""} aria-pressed={r.id === roomId} onClick={() => go(r.id)}># {r.name}{perRoom.get(r.id) ? ` (${perRoom.get(r.id)})` : ""}</button>)}
        </aside>
        <div className="chat-main">
          <div className="chat-channel-mobile">
            <select aria-label="Select channel" value={roomId} onChange={(e) => go(e.target.value as RoomId)}>{ROOMS.map((r) => <option key={r.id} value={r.id}># {r.name}</option>)}</select>
          </div>
          <div className="chat-topic"><h3># {room.name}</h3><p>{room.topic}</p></div>
          <div className="chatlog" ref={log} onScroll={() => { const el = log.current; if (el) { follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 70; if (follow.current) setNewMessages(false); } }} role="log" aria-live="polite" tabIndex={0} aria-label={`Messages in ${room.name}`}>
            {messages.map((m) => (
              <div className={`message ${tagged.has(m.id) ? "tagged" : ""}`} key={m.id}>
                {m.photo ? <img className="message-avatar" src={photoUrl(m.photo)} alt="" loading="lazy" /> : <span className="message-avatar" aria-hidden="true">{m.nick.slice(0, 2).toUpperCase()}</span>}
                <div className="message-text">
                  <strong>{m.nick}</strong> {m.system && <Chip>Moderator</Chip>}{m.guest && <Chip neutral>Guest</Chip>}<span className="time">{time(m.at)}</span>
                  <p><MessageText text={m.text} me={account?.nick} /></p>
                  {!m.system && (m.userId === null || m.userId !== account?.id) && (
                    <button className="textbtn" disabled={reported.has(m.id)} aria-label={`Report message from ${m.nick}`} onClick={() => report(m.id)}>{reported.has(m.id) ? "Reported" : "Report"}</button>
                  )}
                </div>
              </div>
            ))}
            {!messages.length && <div className="empty"><p>No messages in this room yet.</p></div>}
          </div>
          {newMessages && <button className="new-messages" onClick={() => { follow.current = true; log.current?.scrollTo({ top: log.current.scrollHeight, behavior: "smooth" }); setNewMessages(false); }}>New messages ↓</button>}
          {muted ? (
            <div className="chat-note">This room is temporarily muted by the moderator.</div>
          ) : account ? (
            <>
              <Composer room={room.name} canTag onSend={send} />
              <div className="chat-note">Posting as {account.nick}. Type @ to tag someone. <button className="textbtn" onClick={() => setNaming(true)}>Change nickname</button></div>
            </>
          ) : !guests ? (
            <div className="chat-composer"><button className="button primary wide" onClick={() => signIn()}>Sign in to join the conversation</button></div>
          ) : guestName ? (
            <>
              <Composer room={room.name} onSend={send} onTagBlocked={() => signIn()} />
              <div className="chat-note">Chatting as guest {guestName} <button className="textbtn" onClick={() => setGuestName("")}>Change name</button> · <button className="textbtn" onClick={() => signIn()}>Sign in to tag people</button></div>
            </>
          ) : (
            <>
              <form className="chat-composer" onSubmit={joinAsGuest}>
                <input name="name" required minLength={2} maxLength={24} pattern="[A-Za-z0-9_]+" title="Letters, numbers and underscores" autoComplete="off" aria-label="Your guest name" placeholder="Choose a name" />
                <button className="button primary" type="submit">Join as guest</button>
              </form>
              <div className="chat-note">Have an account? <button className="textbtn" onClick={() => signIn()}>Sign in</button></div>
            </>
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
