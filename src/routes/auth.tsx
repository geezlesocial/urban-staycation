import { useEffect, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { Logo } from "@/components/brand/Logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/hooks/use-auth";
import { lovable } from "@/integrations/lovable/index";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/auth")({
  validateSearch: (q: Record<string, unknown>): { redirect?: string } => {
    const r = q["redirect"];
    return typeof r === "string" &&
      r.startsWith("/") &&
      !r.startsWith("//") &&
      !r.includes(String.fromCharCode(92)) &&
      !/\s/.test(r)
      ? { redirect: r }
      : {};
  },
  head: () => ({
    meta: [
      { title: "Sign in — My Urban Staycation" },
      {
        name: "description",
        content: "Sign in or create an account to manage bookings, your wishlist and messages.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AuthPage,
});

function GoogleButton() {
  return (
    <Button
      type="button"
      variant="outline"
      className="h-12 w-full gap-[10px] rounded-xl border-[#747775] bg-[#FFFFFF] px-3 text-sm font-medium text-[#1F1F1F] hover:bg-[#F2F2F2] hover:text-[#1F1F1F]"
      onClick={async () => {
        const r = await lovable.auth.signInWithOAuth("google", {
          redirect_uri: window.location.origin,
        });
        if (r.error) toast.error("Google sign-in did not complete. Please try again.");
      }}
    >
      <svg
        aria-hidden="true"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        className="!h-[18px] !w-[18px]"
      >
        <path
          fill="#4285F4"
          d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
        />
        <path
          fill="#34A853"
          d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
        />
        <path
          fill="#FBBC05"
          d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
        />
        <path
          fill="#EA4335"
          d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
        />
      </svg>
      Continue with Google
    </Button>
  );
}

function AuthPage() {
  const { redirect } = Route.useSearch();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (user) void navigate({ to: redirect ?? "/account/bookings", replace: true });
  }, [user, redirect, navigate]);

  const run = async (fn: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const msg = await fn();
      if (msg) setNotice(msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };
  const signIn = () =>
    run(async () => {
      const { error: e } = await supabase.auth.signInWithPassword({ email, password });
      if (e)
        throw new Error(
          e.message === "Email not confirmed"
            ? "Please confirm your email first. Check your inbox for the link."
            : "That email and password do not match.",
        );
      return null;
    });
  const signUp = () =>
    run(async () => {
      if (password.length < 8) throw new Error("Use a password of at least 8 characters.");
      const { data, error: e } = await supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: window.location.origin, data: { display_name: name.trim() } },
      });
      if (e) throw new Error(e.message);
      return data.session
        ? null
        : "Check your email for a link to confirm your account, then sign in.";
    });
  const reset = () =>
    run(async () => {
      if (!email) throw new Error("Enter your email address above first.");
      const { error: e } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (e) throw new Error(e.message);
      return "If that address has an account, a reset link is on its way.";
    });

  return (
    <div className="container-page flex justify-center py-14 pb-28">
      <div className="w-full max-w-md rounded-3xl border border-border bg-card p-8 shadow-soft">
        <Logo />
        <h1 className="mt-6 text-3xl font-semibold">Welcome</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Sign in to see your bookings, wishlist and messages.
        </p>
        <div className="mt-6">
          <GoogleButton />
        </div>
        <div className="my-6 flex items-center gap-3 text-xs text-muted-foreground">
          <span className="h-px flex-1 bg-border" />
          or with email
          <span className="h-px flex-1 bg-border" />
        </div>
        <Tabs
          defaultValue="in"
          onValueChange={() => {
            setError(null);
            setNotice(null);
          }}
        >
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="in">Sign in</TabsTrigger>
            <TabsTrigger value="up">Create account</TabsTrigger>
          </TabsList>
          <TabsContent value="in">
            <form
              className="mt-4 grid gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                void signIn();
              }}
            >
              <div>
                <Label htmlFor="in-email">Email</Label>
                <Input
                  id="in-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5 h-11"
                />
              </div>
              <div>
                <Label htmlFor="in-pass">Password</Label>
                <Input
                  id="in-pass"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1.5 h-11"
                />
              </div>
              <Button type="submit" className="h-11 font-bold" disabled={busy}>
                {busy ? "Signing in…" : "Sign in"}
              </Button>
              <Button
                type="button"
                variant="link"
                className="h-auto p-0 text-sm"
                onClick={() => void reset()}
              >
                Forgot your password?
              </Button>
            </form>
          </TabsContent>
          <TabsContent value="up">
            <form
              className="mt-4 grid gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                void signUp();
              }}
            >
              <div>
                <Label htmlFor="up-name">Full name</Label>
                <Input
                  id="up-name"
                  required
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1.5 h-11"
                />
              </div>
              <div>
                <Label htmlFor="up-email">Email</Label>
                <Input
                  id="up-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5 h-11"
                />
              </div>
              <div>
                <Label htmlFor="up-pass">Password</Label>
                <Input
                  id="up-pass"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-describedby="up-pass-h"
                  className="mt-1.5 h-11"
                />
                <p id="up-pass-h" className="mt-1 text-xs text-muted-foreground">
                  At least 8 characters.
                </p>
              </div>
              <Button type="submit" className="h-11 font-bold" disabled={busy}>
                {busy ? "Creating…" : "Create account"}
              </Button>
            </form>
          </TabsContent>
        </Tabs>
        {error && (
          <p
            role="alert"
            className="mt-4 rounded-xl bg-destructive/10 p-3 text-sm font-semibold text-destructive"
          >
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="mt-4 rounded-xl bg-accent p-3 text-sm font-semibold">
            {notice}
          </p>
        )}
      </div>
    </div>
  );
}
