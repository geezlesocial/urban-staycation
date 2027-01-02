import { createContext, useContext } from "react";
import type { User } from "@supabase/supabase-js";
type AuthValue = {
  user: User | null;
  chatUser: User | null;
  loading: boolean;
  isStaff: boolean;
  signOut: () => Promise<void>;
};
export const AuthContext = createContext<AuthValue>({
  user: null,
  chatUser: null,
  loading: true,
  isStaff: false,
  signOut: async () => {},
});
export const useAuth = () => useContext(AuthContext);
