import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { bootstrapOwner, getOwnerBootstrapStatus } from "@/lib/owner-bootstrap.functions";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";

export function OwnerBootstrapPanel() {
  const cache = useQueryClient();
  const status = useQuery({
    queryKey: ["owner-bootstrap-status"],
    queryFn: () => getOwnerBootstrapStatus(),
    retry: false,
    staleTime: 0,
  });
  const activate = useMutation({
    mutationFn: () => bootstrapOwner(),
    onSuccess: async () => {
      toast.success("Owner access was granted. Ending all sign-in sessions.");
      const result = await supabase.auth.signOut({ scope: "global" });
      if (result.error) {
        await supabase.auth.signOut({ scope: "local" });
        toast.error("Owner access is recorded. Sign in again to refresh your session.");
      }
      window.location.assign("/auth");
    },
    onError: (error) => toast.error(error.message || "Owner access could not be granted."),
    onSettled: () => void cache.invalidateQueries({ queryKey: ["owner-bootstrap-status"] }),
  });

  if (status.isPending) return null;
  if (status.isError || status.data === "unavailable" || status.data === "not_authorized")
    return null;
  if (status.data === "owner_active") return null;

  const ready = status.data === "ready";
  const message =
    status.data === "email_unverified"
      ? "Verify this account’s email before continuing."
      : status.data === "mfa_required"
        ? "Enroll and verify an authenticator, then sign in again and pass the MFA prompt."
        : status.data === "identity_unavailable"
          ? "The approved identity is unavailable. Contact the database operator."
          : status.data === "owner_already_exists"
            ? "A platform owner is already configured. Ask that owner to manage additional access."
            : "This onboarding authorization has already been used. Contact the database operator.";

  return (
    <section className="mt-6 space-y-3 rounded-2xl border border-border bg-card p-5 shadow-soft">
      <h2 className="text-lg font-semibold">Business owner onboarding</h2>
      {ready ? (
        <>
          <p className="text-sm text-muted-foreground">
            The verified operator approved this account. Continue only if this is the business owner
            identity that was confirmed with them. The grant is audited, and all sessions will be
            signed out after it completes.
          </p>
          <Button
            disabled={activate.isPending}
            onClick={() => {
              if (
                window.confirm(
                  "Grant global business owner access to this verified account and end all sessions?",
                )
              )
                activate.mutate();
            }}
          >
            {activate.isPending ? "Verifying owner access…" : "Complete owner onboarding"}
          </Button>
        </>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          {message}
        </p>
      )}
      {activate.isError && (
        <p role="alert" className="text-sm text-destructive">
          {activate.error.message}
        </p>
      )}
      <Button
        type="button"
        variant="outline"
        disabled={status.isFetching}
        onClick={() => void status.refetch()}
      >
        Refresh onboarding status
      </Button>
    </section>
  );
}
