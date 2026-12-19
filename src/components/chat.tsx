import { Smile } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { findNicks } from "@/lib/api";

const EMOJI = "😀 😂 🤣 😊 😍 😘 😎 🤔 😅 😢 😭 😡 😱 🥳 🤩 😴 🙄 🤝 👍 👎 👏 🙏 💪 👀 👋 🙌 ✌️ 🤞 ❤️ 💚 💔 🔥 ✨ 🎉 💯 ✅ ❌ ⚠️ 💰 💸 📈 📣 📱 🎥 📸 🛍️ 🎁 🚀 ⭐ 🇳🇬".split(" ");

/** Shows @tags in bold, and tags of the reader more strongly. */
export function MessageText({ text, me }: { text: string; me?: string }) {
  return <>{text.split(/(@[A-Za-z0-9_]{2,24})/).map((part, i) => i % 2 ? <span key={i} className={me && part.slice(1).toLowerCase() === me.toLowerCase() ? "tag me" : "tag"}>{part}</span> : <Fragment key={i}>{part}</Fragment>)}</>;
}

export function Composer({ room, canTag, onSend, onTagBlocked }: { room: string; canTag?: boolean; onSend: (text: string) => Promise<boolean>; onTagBlocked?: () => void }) {
  const [text, setText] = useState("");
  const [picking, setPicking] = useState(false);
  const [nicks, setNicks] = useState<string[]>([]);
  const [choice, setChoice] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const typed = /(?:^|\s)@([A-Za-z0-9_]{1,24})$/.exec(text)?.[1];

  useEffect(() => {
    setNicks([]);
    setChoice(0);
    if (!canTag || !typed) return;
    let current = true;
    const timer = setTimeout(() => findNicks(typed).then((found) => { if (current) setNicks(found); }, () => {}), 150);
    return () => { current = false; clearTimeout(timer); };
  }, [typed, canTag]);

  function change(value: string) {
    // Guests are asked to sign in as soon as they try to tag.
    if (!canTag && /(^|\s)@$/.test(value) && value.length > text.length) return onTagBlocked?.();
    setText(value);
  }
  function tag(nick: string) {
    setText(text.replace(/@[A-Za-z0-9_]*$/, `@${nick} `));
    input.current?.focus();
  }
  function addEmoji(emoji: string) {
    const el = input.current!, at = el.selectionStart ?? text.length, end = el.selectionEnd ?? at;
    if (text.length + emoji.length > 300) return;
    setText(text.slice(0, at) + emoji + text.slice(end));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(at + emoji.length, at + emoji.length); });
  }
  function keys(e: KeyboardEvent) {
    if (e.key === "Escape") { setPicking(false); setNicks([]); }
    if (!nicks.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setChoice((choice + (e.key === "ArrowDown" ? 1 : nicks.length - 1)) % nicks.length); }
    if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); tag(nicks[choice]!); }
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    setPicking(false);
    // Cleared at once, so the next message can be typed while this one is on its way. It comes back if it didn't send.
    setText("");
    if (!(await onSend(text))) setText((next) => next || text);
  }
  return (
    <div className="composerwrap" onKeyDown={keys}>
      {nicks.length > 0 && (
        <div className="picker nicks" role="listbox" aria-label="People to tag">
          {nicks.map((n, i) => <button key={n} type="button" role="option" aria-selected={i === choice} className={i === choice ? "active" : ""} onClick={() => tag(n)}>@{n}</button>)}
        </div>
      )}
      {picking && <div className="picker emoji" role="group" aria-label="Emoji">{EMOJI.map((x) => <button key={x} type="button" aria-label={`Add ${x}`} onClick={() => addEmoji(x)}>{x}</button>)}</div>}
      <form className="chat-composer" onSubmit={send}>
        <button type="button" className="button outline emojibtn" aria-label="Emoji" aria-expanded={picking} onClick={() => setPicking(!picking)}><Smile size={19} /></button>
        <input ref={input} value={text} onChange={(e) => change(e.target.value)} maxLength={300} required autoComplete="off" aria-label="Message" placeholder={`Message #${room}`} />
        <button className="button primary" type="submit">Send</button>
      </form>
    </div>
  );
}
