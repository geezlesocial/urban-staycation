import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function SignInSecurity({ userId }: { userId: string }) {
  const [enrolling, setEnrolling] = useState<{ id: string; qr: string } | null>(null);
  const [code, setCode] = useState("");
  const mfa = supabase.auth.mfa;
  const status = useQuery({
    queryKey: ["mfa", userId],
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const factors = await mfa.listFactors();
      const level = await mfa.getAuthenticatorAssuranceLevel();
      if (factors.error || level.error) throw new Error("MFA unavailable");
      return { verified: level.data.currentLevel === "aal2", factor: factors.data.totp[0]?.id };
    },
  });
  const change = useMutation({
    mutationFn: async (action: "start" | "verify" | "revoke" | "cancel") => {
      if (action === "revoke") {
        const result = await supabase.auth.signOut({ scope: "others" });
        if (result.error) throw result.error;
        return "Other sessions signed out. Existing access tokens may remain valid until expiry.";
      }
      if (action === "start") {
        const result = await mfa.enroll({ factorType: "totp", issuer: "My Urban Staycation" });
        if (result.error) throw result.error;
        setEnrolling({ id: result.data.id, qr: result.data.totp.qr_code });
        return;
      }
      if (action === "cancel" && enrolling) {
        const result = await mfa.unenroll({ factorId: enrolling.id });
        if (result.error) throw result.error;
      } else {
        const factorId = enrolling?.id ?? status.data?.factor;
        if (!factorId || !/^\d{6}$/.test(code)) throw new Error("Invalid code");
        const result = await mfa.challengeAndVerify({ factorId, code });
        if (result.error) throw result.error;
      }
      setEnrolling(null);
      setCode("");
      await status.refetch();
      return action === "verify" ? "Authenticator verified." : undefined;
    },
    onSuccess: (message) => {
      if (message) toast.success(message);
    },
    onError: () =>
      toast.error("Could not change sign-in security. Verify your code or sign in again."),
  });
  return (
    <details className="mt-6 rounded-2xl border bg-card p-5">
      <summary className="cursor-pointer font-semibold">Sign-in security</summary>
      <fieldset disabled={change.isPending} className="mt-4 space-y-4 text-sm">
        {status.isPending ? (
          <p role="status">Checking authentication…</p>
        ) : status.isError ? (
          <Button onClick={() => void status.refetch()}>Retry authentication check</Button>
        ) : status.data.verified ? (
          <p>Two-factor verification active for this session.</p>
        ) : !enrolling && !status.data.factor ? (
          <Button onClick={() => change.mutate("start")}>Set up authenticator</Button>
        ) : (
          <form
            className="max-w-sm space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              change.mutate("verify");
            }}
          >
            {enrolling && (
              <>
                <p>Scan this private code in your authenticator. Never share it.</p>
                <img alt="Authenticator setup code" width={200} src={enrolling.qr} />
              </>
            )}
            <label>
              Six-digit authenticator code
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
            </label>
            <Button>Verify</Button>
            {enrolling && (
              <Button type="button" variant="ghost" onClick={() => change.mutate("cancel")}>
                Cancel setup
              </Button>
            )}
          </form>
        )}
        <p>
          Lost your authenticator? Contact the verified business operator for identity recovery.
          Never share your setup image or verification codes. Password reset alone cannot restore
          staff access.
        </p>
        <div>
          <Button
            variant="outline"
            onClick={() => {
              if (window.confirm("Sign out your other devices?")) change.mutate("revoke");
            }}
          >
            Sign out other devices
          </Button>
        </div>
      </fieldset>
    </details>
  );
}
