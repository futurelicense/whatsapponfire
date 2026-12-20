import { useState, type FormEvent } from "react";
import { STATES } from "@/lib/catalog";
import { currentAccount, normalizePhone, signUpProblem } from "@/lib/domain";
import { getState, openSession } from "@/lib/store";
import { supabase } from "@/lib/supabase";
import { invitedBy } from "@/lib/visitor";
import { Modal } from "./ui";
import { useUi } from "./ui-provider";

export type AuthMode = "signup" | "signin";
type Mode = "signup" | "signin" | "forgot";
const COPY = {
  signup: { title: "Create your account", action: "Create account & continue" },
  signin: { title: "Welcome back", action: "Sign in & continue" },
  forgot: { title: "Reset your password", action: "Send reset link" },
};
const MESSAGES: Record<string, string> = {
  invalid_credentials: "Email or password is incorrect.",
  email_not_confirmed: "Confirm your email first. Check your inbox for the link.",
  user_already_exists: "An account with that email already exists. Sign in instead.",
  weak_password: "Choose a stronger password.",
  email_address_invalid: "That email address can’t be used.",
  over_email_send_rate_limit: "Too many emails sent recently. Try again later.",
  over_request_rate_limit: "Too many attempts. Wait a few minutes and try again.",
};

export function AuthModal({ onClose, onDone, initialMode = "signin" }: { onClose: () => void; onDone: () => void; initialMode?: AuthMode }) {
  const { toast } = useUi();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [error, setError] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [busy, setBusy] = useState(false);
  const go = (next: Mode) => { setMode(next); setError(""); };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const get = (key: string) => String(form.get(key) ?? "");
    const email = get("email").trim(), password = get("password");
    const problem = mode === "signup" ? signUpProblem({ name: get("name"), mobile: get("mobile"), password }) : null;
    if (problem) return setError(problem);
    setBusy(true);
    setError("");
    try {
      if (mode === "forgot") {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/reset` });
        if (error) throw error;
        return setSentTo(email);
      }
      const { data, error } = mode === "signup"
        ? await supabase.auth.signUp({ email, password, options: { data: { name: get("name").trim(), mobile: normalizePhone(get("mobile")), state: get("state"), ref: invitedBy() }, emailRedirectTo: location.origin } })
        : await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      if (!data.session) return setSentTo(email);
      await openSession(data.session.user.id);
      const account = currentAccount(getState());
      if (!account) throw new Error("Profile did not load");
      if (account.suspended) return onClose(); // Shell signs them out and explains.
      toast(`Welcome, ${account.name}`);
      onDone();
    } catch (ex) {
      setError(MESSAGES[(ex as { code?: string }).code ?? ""] ?? "Something went wrong. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (sentTo)
    return (
      <Modal label="Check your email" onClose={onClose}>
        <div className="eyebrow">One more step</div>
        <h2>Check your email</h2>
        <p>{mode === "forgot" ? `If ${sentTo} has an account, we’ve sent it a link to set a new password.` : `We’ve sent a confirmation link to ${sentTo}. Open it to finish signing up. If you already have an account, sign in instead.`}</p>
        <button className="button primary wide gap" onClick={() => { setSentTo(""); go("signin"); }}>Back to sign in</button>
      </Modal>
    );
  const signup = mode === "signup";
  return (
    <Modal presentation="page" label="Your account" onClose={onClose}>
      <div className="eyebrow">Your account</div>
      <h2>{COPY[mode].title}</h2>
      <p>{mode === "forgot" ? "We’ll email you a link to choose a new one." : "Sign in to book a campaign, track your orders or join the chat."}</p>
      {mode !== "forgot" && (
        <div className="auth-switch gap">
          <button type="button" aria-pressed={signup} className={`button ${signup ? "primary" : "outline"}`} onClick={() => go("signup")}>Sign up</button>
          <button type="button" aria-pressed={!signup} className={`button ${signup ? "outline" : "primary"}`} onClick={() => go("signin")}>Sign in</button>
        </div>
      )}
      <form key={mode} className="fields gap" onSubmit={submit}>
        {signup && (
          <>
            <label className="field">Full name<input name="name" required maxLength={80} autoComplete="name" /></label>
            <div className="formrow">
              <label className="field">Mobile number<input name="mobile" required type="tel" maxLength={20} autoComplete="tel" placeholder="08000000000" /></label>
              <label className="field">State<select name="state" required defaultValue=""><option value="">Select state</option>{STATES.map((x) => <option key={x}>{x}</option>)}</select></label>
            </div>
          </>
        )}
        <label className="field">Email address<input name="email" required type="email" maxLength={120} autoComplete="email" /></label>
        {mode !== "forgot" && <label className="field">Password<input name="password" type="password" required minLength={signup ? 8 : undefined} maxLength={72} autoComplete={signup ? "new-password" : "current-password"} placeholder={signup ? "At least 8 characters" : undefined} /></label>}
        {signup && <label className="check"><input type="checkbox" required /> I am 18 or older and agree to follow the marketplace rules.</label>}
        <p className="formerror" role="alert">{error}</p>
        <button className="button primary" type="submit" disabled={busy}>{busy ? "Please wait…" : COPY[mode].action}</button>
        {mode === "signin" && <button type="button" className="textbtn" onClick={() => go("forgot")}>Forgot your password?</button>}
        {mode === "forgot" && <button type="button" className="textbtn" onClick={() => go("signin")}>Back to sign in</button>}
      </form>
    </Modal>
  );
}
