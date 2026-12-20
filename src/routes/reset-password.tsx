import { useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "Set a new password — My Urban Staycation" },
      { name: "description", content: "Choose a new password for your account." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ResetPassword,
});

function ResetPassword() {
  const navigate = useNavigate();
  const [ready, setReady] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const recovery = window.location.hash.includes("type=recovery");
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") setReady(true);
    });
    void supabase.auth
      .getSession()
      .then(({ data }) => setReady((r) => r ?? (recovery || Boolean(data.session))));
    return () => sub.subscription.unsubscribe();
  }, []);
  return (
    <div className="container-page flex justify-center py-16">
      <div className="w-full max-w-md rounded-3xl border border-border bg-card p-8 shadow-soft">
        <h1 className="text-3xl font-semibold">Set a new password</h1>
        {ready === false ? (
          <>
            <p className="mt-3 text-sm text-muted-foreground">
              This reset link is no longer valid. Request a new one from the sign-in page.
            </p>
            <Button asChild className="mt-6">
              <Link to="/auth">Back to sign in</Link>
            </Button>
          </>
        ) : (
          <form
            className="mt-6 grid gap-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (password.length < 8) return setError("Use a password of at least 8 characters.");
              setBusy(true);
              setError(null);
              const { error: err } = await supabase.auth.updateUser({ password });
              setBusy(false);
              if (err) return setError(err.message);
              toast.success("Password updated");
              void navigate({ to: "/account/bookings" });
            }}
          >
            <div>
              <Label htmlFor="new-pass">New password</Label>
              <Input
                id="new-pass"
                type="password"
                minLength={8}
                required
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 h-11"
              />
            </div>
            {error && (
              <p role="alert" className="text-sm font-semibold text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" className="h-11 font-bold" disabled={busy || ready === null}>
              {busy ? "Saving…" : "Save password"}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
