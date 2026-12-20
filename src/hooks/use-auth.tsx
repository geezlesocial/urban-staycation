import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

type AuthValue = {
  user: User | null;
  chatUser: User | null;
  loading: boolean;
  isStaff: boolean;
  signOut: () => Promise<void>;
};
const AuthContext = createContext<AuthValue>({
  user: null,
  chatUser: null,
  loading: true,
  isStaff: false,
  signOut: async () => {},
});
const STAFF_ROLES = ["owner", "admin", "staff", "support"];

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [isStaff, setIsStaff] = useState(false);

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      setUser(data.session?.user ?? null);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      setUser(session?.user ?? null);
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      void router.invalidate();
      if (event !== "SIGNED_OUT") void queryClient.invalidateQueries();
    });
    return () => sub.subscription.unsubscribe();
  }, [router, queryClient]);

  const userId = user?.id;
  useEffect(() => {
    if (!userId) {
      setIsStaff(false);
      return;
    }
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
  }, [userId]);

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
export const useAuth = () => useContext(AuthContext);
