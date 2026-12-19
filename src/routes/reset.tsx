import { createFileRoute } from "@tanstack/react-router";
import type { FormEvent } from "react";
import { RequireAccount } from "@/components/RequireAccount";
import { PageHead, pageTitle } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { UserError } from "@/lib/api";
import { supabase } from "@/lib/supabase";

export const Route = createFileRoute("/reset")({ head: () => pageTitle("New password"), component: Reset });

function Reset() {
  const { run, busy } = useUi();
  const navigate = Route.useNavigate();
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password"));
    const ok = await run(async () => {
      const { error } = await supabase.auth.updateUser({ password });
      if (error?.code === "same_password") throw new UserError("Choose a password you haven’t used here before.");
      if (error?.code === "weak_password") throw new UserError("Choose a stronger password.");
      if (error) throw error;
    }, "Password updated");
    if (ok) void navigate({ to: "/dashboard" });
  }
  return (
    <>
      <PageHead tag="Your account" title="Choose a new password.">You’ll stay signed in on this device.</PageHead>
      <RequireAccount reason="This reset link has expired or was already used. Request a new one from the sign-in box.">
        {() => (
          <form className="card fields" style={{ maxWidth: 480 }} onSubmit={save}>
            <label className="field">New password<input name="password" type="password" required minLength={8} maxLength={72} autoComplete="new-password" placeholder="At least 8 characters" /></label>
            <button className="button primary" type="submit" disabled={busy}>Save password</button>
          </form>
        )}
      </RequireAccount>
    </>
  );
}
