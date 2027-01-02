import type { User } from "@supabase/supabase-js";
import { AppState } from "react-native";
import { useEffect, useMemo, useState } from "react";

import { authConfigured, supabase } from "./supabase";
import { AuthContext } from "./context";

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(!authConfigured);

  useEffect(() => {
    const client = supabase;
    if (!client) return;

    let active = true;
    void client.auth
      .getSession()
      .then(({ data, error }) => {
        if (error) throw error;
        if (active) {
          setUser(data.session?.user ?? null);
          setReady(true);
        }
      })
      .catch(() => {
        if (active) setReady(true);
      });

    const { data } = client.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      setReady(true);
    });
    const appStateSubscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void client.auth.startAutoRefresh();
      else void client.auth.stopAutoRefresh();
    });

    return () => {
      active = false;
      data.subscription.unsubscribe();
      appStateSubscription.remove();
    };
  }, []);

  const value = useMemo(() => ({ configured: authConfigured, ready, user }), [ready, user]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
