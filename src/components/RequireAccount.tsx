import type { ReactNode } from "react";
import { currentAccount, type Account } from "@/lib/domain";
import { retry, useStore } from "@/lib/store";
import { useUi } from "./ui-provider";

/** Shows children once data has loaded, and a way out if it couldn't. */
export function Loaded({ children }: { children: ReactNode }) {
  const status = useStore((s) => s.status);
  if (status === "ready") return <>{children}</>;
  if (status === "loading") return <div role="status" aria-label="Loading content" aria-busy="true" className="loading-cards">{[0, 1, 2].map((n) => <div className="skeleton-card" key={n} aria-hidden="true"><span className="skeleton-avatar" /><span className="skeleton-line" /><span className="skeleton-line short" /><span className="skeleton-line" /></div>)}</div>;
  return (
    <div className="card empty" role="alert">
      <h3>We couldn’t load this</h3>
      <p>Check your connection and try again.</p>
      <div className="actions centered"><button className="button primary" onClick={() => void retry()}>Try again</button></div>
    </div>
  );
}

export function RequireAccount({ reason, children }: { reason: string; children: (account: Account) => ReactNode }) {
  const { signIn } = useUi();
  const account = useStore(currentAccount);
  return (
    <Loaded>
      {account ? children(account) : (
        <div className="card empty">
          <h3>Sign in to continue</h3>
          <p>{reason}</p>
          <div className="actions centered"><button className="button primary" onClick={() => signIn()}>Sign in or sign up</button></div>
        </div>
      )}
    </Loaded>
  );
}
