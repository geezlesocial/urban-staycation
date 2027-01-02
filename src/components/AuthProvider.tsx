import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

import { AuthContext } from "@/hooks/use-auth";
const STAFF_ROLES = ["owner", "admin", "staff", "support"];

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [isStaff, setIsStaff] = useState(false);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    try {
      const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
        if (!active) return;
        setUser(session?.user ?? null);
        setLoading(false);
        if (event === "SIGNED_OUT") queryClient.clear();
        if (
          event !== "SIGNED_IN" &&
          event !== "SIGNED_OUT" &&
          event !== "USER_UPDATED" &&
          event !== "MFA_CHALLENGE_VERIFIED"
        )
          return;
        void router.invalidate();
        if (event !== "SIGNED_OUT") void queryClient.invalidateQueries();
      });
      unsubscribe = () => sub.subscription.unsubscribe();
      void supabase.auth
        .getSession()
        .then(({ data }) => {
          if (active) setUser(data.session?.user ?? null);
        })
        .catch(() => {
          if (active) setUser(null);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    } catch {
      setUser(null);
      setLoading(false);
    }
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [router, queryClient]);

  const userId = user?.id;
  useEffect(() => {
    setIsStaff(false);
    if (!userId || !user?.email_confirmed_at || user.is_anonymous) return;
    let live = true;
    void supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId)
      .is("property_id", null)
      .then(({ data }) => {
        if (live) setIsStaff((data ?? []).some((r) => STAFF_ROLES.includes(r.role)));
      });
    return () => {
      live = false;
    };
  }, [userId, user?.email_confirmed_at, user?.is_anonymous]);

  const signOut = useCallback(async () => {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    await navigate({ to: "/auth", replace: true });
  }, [queryClient, navigate]);

  return (
    <AuthContext.Provider
      value={{ user: user?.is_anonymous ? null : user, chatUser: user, loading, isStaff, signOut }}
    >
      {children}
    </AuthContext.Provider>
  );
}
