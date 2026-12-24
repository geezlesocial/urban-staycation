import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { SignInSecurity } from "@/components/SignInSecurity";
import { OwnerBootstrapPanel } from "@/components/OwnerBootstrapPanel";

export const Route = createFileRoute("/_authenticated/account/profile")({
  head: () => ({
    meta: [
      { title: "Your profile — My Urban Staycation" },
      { name: "description", content: "Your contact details and preferences." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Profile,
});

function Profile() {
  const { userId } = Route.useRouteContext();
  const { user, signOut } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["profile", userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("display_name,phone,marketing_consent")
        .eq("id", userId)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [marketing, setMarketing] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (q.data) {
      setName(q.data.display_name ?? "");
      setPhone(q.data.phone ?? "");
      setMarketing(q.data.marketing_consent);
    }
  }, [q.data]);
  return (
    <div className="container-page max-w-2xl py-10 pb-28">
      <p className="eyebrow">Your account</p>
      <h1 className="mt-2 text-4xl font-semibold">Profile</h1>
      <p className="mt-2 text-sm text-muted-foreground">Signed in as {user?.email}</p>
      {user?.email_confirmed_at && <SignInSecurity key={userId} userId={userId} />}
      {user?.email_confirmed_at && <OwnerBootstrapPanel />}
      {q.isError && (
        <p role="alert" className="mt-6 text-destructive">
          Your profile could not be loaded.
        </p>
      )}
      <form
        className="mt-8 grid gap-5 rounded-2xl border border-border bg-card p-6"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const { error } = await supabase.from("profiles").upsert({
            id: userId,
            display_name: name.trim() || null,
            phone: phone.trim() || null,
            marketing_consent: marketing,
            updated_at: new Date().toISOString(),
          });
          setBusy(false);
          if (error) return void toast.error("Your profile could not be saved.");
          toast.success("Profile saved");
          void qc.invalidateQueries({ queryKey: ["profile", userId] });
        }}
      >
        <div>
          <Label htmlFor="p-name">Full name</Label>
          <Input
            id="p-name"
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            className="mt-1.5 h-11"
          />
        </div>
        <div>
          <Label htmlFor="p-phone">Phone</Label>
          <Input
            id="p-phone"
            type="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            maxLength={40}
            className="mt-1.5 h-11"
          />
        </div>
        <label className="flex items-center justify-between gap-4 text-sm">
          <span>
            <span className="font-semibold">Offers by email</span>
            <span className="block text-muted-foreground">
              Occasional emails about new stays and offers.
            </span>
          </span>
          <Switch checked={marketing} onCheckedChange={setMarketing} />
        </label>
        <Button type="submit" className="h-11 font-bold" disabled={busy || q.isPending}>
          {busy ? "Saving…" : "Save changes"}
        </Button>
      </form>
      <Button variant="outline" className="mt-6" onClick={() => void signOut()}>
        Sign out
      </Button>
    </div>
  );
}
