import type { User } from "@supabase/supabase-js";
import { createContext, useContext } from "react";

import { authConfigured } from "./supabase";

type AuthContextValue = {
  configured: boolean;
  ready: boolean;
  user: User | null;
};

export const AuthContext = createContext<AuthContextValue>({
  configured: authConfigured,
  ready: !authConfigured,
  user: null,
});

export function useAuth() {
  return useContext(AuthContext);
}
