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
import { getStaffAccessStatus } from "@/lib/admin.functions";
import {
  parseEmailNotificationPreferences,
  type EmailNotificationPreferences,
} from "@/lib/email-notification-preferences";

export const Route = createFileRoute("/_authenticated/account/profile")({
  validateSearch: (search: Record<string, unknown>) =>
    search["showAdminAccess"] === true || search["showAdminAccess"] === "true"
      ? { showAdminAccess: true }
      : {},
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
  const showAdminAccess = Route.useSearch().showAdminAccess === true;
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
  const emailPreferencesQuery = useQuery({
    queryKey: ["email-notification-preferences", userId],
    enabled: Boolean(user?.email_confirmed_at),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("read_my_email_notification_preferences");
      if (error) throw error;
      return parseEmailNotificationPreferences(data);
    },
    retry: false,
    staleTime: 0,
  });
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [marketing, setMarketing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [emailPreferences, setEmailPreferences] = useState<EmailNotificationPreferences>({
    reviewInvitationEmail: true,
    unreadMessageEmail: true,
    version: 0,
  });
  const [emailPreferencesBusy, setEmailPreferencesBusy] = useState(false);
  const adminAccess = useQuery({
    queryKey: ["admin-access-status", userId],
    queryFn: () => getStaffAccessStatus(),
    enabled: showAdminAccess,
    retry: false,
    staleTime: 0,
  });
  useEffect(() => {
    if (q.data) {
      setName(q.data.display_name ?? "");
      setPhone(q.data.phone ?? "");
      setMarketing(q.data.marketing_consent);
    }
  }, [q.data]);
  useEffect(() => {
    if (emailPreferencesQuery.data) setEmailPreferences(emailPreferencesQuery.data);
  }, [emailPreferencesQuery.data]);
  return (
    <div className="container-page max-w-2xl py-10 pb-28">
      <p className="eyebrow">Your account</p>
      <h1 className="mt-2 text-4xl font-semibold">Profile</h1>
      <p className="mt-2 text-sm text-muted-foreground">Signed in as {user?.email}</p>
      {showAdminAccess && (
        <section
          aria-labelledby="admin-access-heading"
          className="mt-6 space-y-3 rounded-2xl border border-border bg-card p-5 shadow-soft"
        >
          <h2 id="admin-access-heading" className="text-lg font-semibold">
            Administrator access
          </h2>
          {adminAccess.isPending ? (
            <p role="status" className="text-sm text-muted-foreground">
              Checking this account’s administrator access…
            </p>
          ) : adminAccess.isError ? (
            <p role="alert" className="text-sm text-destructive">
              The administrator access check could not be completed. Refresh or contact the verified
              platform operator. No access was changed.
            </p>
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              {adminAccess.data === "role_not_assigned"
                ? "This account does not have a global administrator role. Standard customer registration does not grant admin access. Ask the verified platform owner to confirm the account and use the audited owner onboarding or role-management process."
                : adminAccess.data === "email_confirmation_required"
                  ? "Confirm this account’s email address, then sign in again before administrator access can be checked."
                  : adminAccess.data === "authenticator_required"
                    ? "A verified authenticator is required before the staff role can be checked. If you expect administrator access, contact the verified platform owner."
                    : adminAccess.data === "mfa_step_up_required"
                      ? "Your current session has not completed the required MFA step-up. Sign out and sign in again, then complete the authenticator prompt."
                      : adminAccess.data === "environment_not_ready"
                        ? "Administrator access is unavailable because this application environment has not passed its security configuration checks. Contact the platform operator."
                        : adminAccess.data === "role_check_unavailable"
                          ? "The database could not verify administrator authorization. Contact the platform operator to verify the managed authorization setup."
                          : adminAccess.data === "identity_not_verified"
                            ? "The current sign-in identity could not be verified. Sign out and sign in again."
                            : "Administrator access is verified for this account. Open the staff desk again."}
            </p>
          )}
          <Button
            type="button"
            variant="outline"
            disabled={adminAccess.isFetching}
            onClick={() => void adminAccess.refetch()}
          >
            Check access again
          </Button>
        </section>
      )}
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
      {user?.email_confirmed_at && (
        <form
          className="mt-5 grid gap-5 rounded-2xl border border-border bg-card p-6"
          onSubmit={async (event) => {
            event.preventDefault();
            setEmailPreferencesBusy(true);
            try {
              const { data, error } = await supabase.rpc("save_my_email_notification_preferences", {
                p_review_invitation_email: emailPreferences.reviewInvitationEmail,
                p_unread_message_email: emailPreferences.unreadMessageEmail,
                p_expected_version: emailPreferences.version,
              });
              if (error || typeof data !== "number" || !Number.isInteger(data) || data < 1) {
                toast.error(
                  error?.message.includes("EMAIL_PREFERENCE_VERSION_CONFLICT")
                    ? "Your notification preferences changed in another session. Reload and try again."
                    : "Your email preferences could not be saved in this environment.",
                );
                return;
              }
              setEmailPreferences((current) => ({ ...current, version: data }));
              toast.success("Email preferences saved");
              void qc.invalidateQueries({ queryKey: ["email-notification-preferences", userId] });
            } catch {
              toast.error(
                "Your email preferences could not be saved. Check your connection and try again.",
              );
            } finally {
              setEmailPreferencesBusy(false);
            }
          }}
        >
          <div>
            <h2 className="text-lg font-semibold">Email notification preferences</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Booking confirmations, reservation changes, vendor decisions, and support updates
              remain on. You can control optional review and unread-message emails here.
            </p>
          </div>
          {emailPreferencesQuery.isError ? (
            <p role="status" className="text-sm text-muted-foreground">
              Preference controls are not available in this environment. No notification setting was
              changed.
            </p>
          ) : (
            <>
              <label className="flex items-center justify-between gap-4 text-sm">
                <span>
                  <span className="font-semibold">Post-stay review invitations</span>
                  <span className="block text-muted-foreground">
                    Receive one invitation after an eligible completed stay.
                  </span>
                </span>
                <Switch
                  checked={emailPreferences.reviewInvitationEmail}
                  onCheckedChange={(checked) =>
                    setEmailPreferences((current) => ({
                      ...current,
                      reviewInvitationEmail: checked,
                    }))
                  }
                  disabled={emailPreferencesQuery.isPending || emailPreferencesBusy}
                />
              </label>
              <label className="flex items-center justify-between gap-4 text-sm">
                <span>
                  <span className="font-semibold">Unread support messages</span>
                  <span className="block text-muted-foreground">
                    Receive an email when a new support message is still unread at delivery time.
                  </span>
                </span>
                <Switch
                  checked={emailPreferences.unreadMessageEmail}
                  onCheckedChange={(checked) =>
                    setEmailPreferences((current) => ({ ...current, unreadMessageEmail: checked }))
                  }
                  disabled={emailPreferencesQuery.isPending || emailPreferencesBusy}
                />
              </label>
              <Button
                type="submit"
                className="h-11 font-bold"
                disabled={
                  emailPreferencesQuery.isPending ||
                  emailPreferencesQuery.isError ||
                  emailPreferencesBusy
                }
              >
                {emailPreferencesBusy ? "Saving…" : "Save email preferences"}
              </Button>
            </>
          )}
        </form>
      )}
      <Button variant="outline" className="mt-6" onClick={() => void signOut()}>
        Sign out
      </Button>
    </div>
  );
}
