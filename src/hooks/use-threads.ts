import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { listThreads } from "@/lib/messages.functions";

export function useThreads(userId: string, staff: boolean) {
  const cache = useQueryClient();
  const threads = useQuery({
    queryKey: ["inbox", userId, staff],
    queryFn: () => listThreads({ data: { staff } }),
    enabled: !!userId,
    gcTime: 0,
    refetchInterval: staff ? 10000 : 30000,
    retry: 1,
  });
  useEffect(() => {
    if (!userId) return;
    const refreshInbox = () => {
      void cache.invalidateQueries({ queryKey: ["inbox", userId] });
      void cache.invalidateQueries({ queryKey: ["history", userId] });
    };
    const refreshRouting = () => {
      void cache.invalidateQueries({ queryKey: ["support-routing", userId] });
      void cache.invalidateQueries({ queryKey: ["conversation-routing-state", userId] });
      void cache.invalidateQueries({ queryKey: ["support-assignment-notifications", userId] });
      void cache.invalidateQueries({ queryKey: ["assignment-history", userId] });
    };
    const refresh = () => {
      refreshInbox();
      refreshRouting();
    };
    const refreshNotifications = () => {
      refreshInbox();
      void cache.invalidateQueries({ queryKey: ["support-assignment-notifications", userId] });
    };
    const channel = supabase
      .channel(`inbox:${crypto.randomUUID()}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        refreshInbox,
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "conversations" },
        refresh,
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "support_assignment_notifications" } as never,
        refreshNotifications,
      )
      .subscribe((state) => {
        if (state === "SUBSCRIBED") refresh();
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, cache]);
  return threads;
}
