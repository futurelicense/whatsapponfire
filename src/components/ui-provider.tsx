import { useNavigate } from "@tanstack/react-router";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { UserError } from "@/lib/api";
import { currentAccount, type Selection } from "@/lib/domain";
import { getState } from "@/lib/store";
import { AuthModal } from "./AuthModal";
import { BriefModal } from "./BriefModal";

interface Ui {
  toast: (message: string) => void;
  /** Make a change. Resolves to false, with the reason shown, if it didn't go through. One at a time, so double clicks are harmless. */
  run: (change: () => Promise<unknown>, success?: string) => Promise<boolean>;
  /** True while a change is being saved. */
  busy: boolean;
  /** Open sign-in, then continue with what the user was doing. */
  signIn: (next?: () => void) => void;
  /** Start booking: sign in if needed, then fill in the brief. */
  book: (selection: Selection) => void;
}
const UiContext = createContext<Ui | null>(null);
export const useUi = () => {
  const ui = useContext(UiContext);
  if (!ui) throw new Error("useUi must be used inside UiProvider");
  return ui;
};

export function UiProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const toastRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [auth, setAuth] = useState<{ next?: () => void } | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);

  const toast = useCallback((message: string) => {
    const el = toastRef.current;
    if (!el) return;
    el.textContent = message;
    // Re-opening the popover puts it above any dialog that is open.
    if (el.matches(":popover-open")) el.hidePopover();
    el.showPopover();
    clearTimeout(timer.current);
    timer.current = setTimeout(() => el.matches(":popover-open") && el.hidePopover(), 4000);
  }, []);

  const run = useCallback(async (change: () => Promise<unknown>, success?: string) => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    try {
      await change();
      if (success) toast(success);
      return true;
    } catch (error) {
      if (!(error instanceof UserError)) console.error(error);
      toast(error instanceof UserError ? error.message : "That didn’t save. Check your connection and try again.");
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [toast]);

  const ui = useMemo<Ui>(() => {
    const signIn = (next?: () => void) => setAuth({ next });
    return {
      toast, run, busy, signIn,
      book: (s) => (currentAccount(getState()) ? setSelection(s) : signIn(() => setSelection(s))),
    };
  }, [toast, run, busy]);

  return (
    <UiContext.Provider value={ui}>
      {children}
      {auth && <AuthModal onClose={() => setAuth(null)} onDone={() => { setAuth(null); auth.next?.(); }} />}
      {selection && (
        <BriefModal selection={selection} onClose={() => setSelection(null)} onAdded={() => { setSelection(null); void navigate({ to: "/checkout" }); }} />
      )}
      <div ref={toastRef} className="toast" popover="manual" role="status" aria-live="polite" />
    </UiContext.Provider>
  );
}
