import { toast } from "sonner";
import { noticeTemplates } from "@/lib/notices";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import { MessageCircle, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { Inbox } from "./Inbox";
import { useThreads } from "@/hooks/use-threads";

export function Chat() {
  const { chatUser, loading, signOut } = useAuth();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [coversHomeSearch, setCoversHomeSearch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const widgetRef = useRef<HTMLDivElement>(null);
  const threads = useThreads(chatUser?.id ?? "", false);
  const count = threads.data?.reduce((total, thread) => total + thread.unread, 0) ?? 0;
  const previous = useRef<{ userId: string; count: number } | undefined>(undefined);
  const [alerts, setAlerts] = useState(false);
  useEffect(() => {
    const userId = chatUser?.id;
    if (!userId || !threads.data) {
      previous.current = undefined;
      return;
    }
    const last = previous.current;
    if (alerts && last?.userId === userId && last.count < count && pathname !== "/account/messages")
      toast.info(noticeTemplates.message, { id: "inbox-update" });
    previous.current = { userId, count };
  }, [chatUser?.id, threads.data, count, alerts, pathname]);
  useEffect(() => {
    setAlerts(false);
  }, [chatUser?.id]);
  useEffect(() => {
    if (pathname !== "/") {
      setCoversHomeSearch(false);
      return;
    }

    let frame = 0;
    const measure = () => {
      const widget = widgetRef.current?.getBoundingClientRect();
      const search = document.querySelector(".home-hero__search")?.getBoundingClientRect();
      const covered =
        !open &&
        !!widget &&
        !!search &&
        widget.left < search.right &&
        widget.right > search.left &&
        widget.top < search.bottom &&
        widget.bottom > search.top;
      setCoversHomeSearch((current) => (current === covered ? current : covered));
    };
    const scheduleMeasure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const resizeObserver = new ResizeObserver(scheduleMeasure);
    if (widgetRef.current) resizeObserver.observe(widgetRef.current);
    const search = document.querySelector(".home-hero__search");
    if (search) resizeObserver.observe(search);
    const mutationObserver = new MutationObserver(scheduleMeasure);
    mutationObserver.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("scroll", scheduleMeasure, { passive: true });
    window.addEventListener("resize", scheduleMeasure);
    scheduleMeasure();
    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener("scroll", scheduleMeasure);
      window.removeEventListener("resize", scheduleMeasure);
    };
  }, [open, pathname]);
  const stay = pathname.startsWith("/stays/");
  if (pathname === "/account/messages") return null;
  async function guest() {
    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      if (data.session) return;
      const result = await supabase.auth.signInAnonymously();
      if (result.error) setUnavailable(true);
    } catch {
      setUnavailable(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      ref={widgetRef}
      aria-hidden={coversHomeSearch || undefined}
      inert={coversHomeSearch}
      data-chat-overlaps-search={coversHomeSearch ? "true" : undefined}
      className={`fixed right-4 z-40 ${stay ? "bottom-40 md:bottom-24 lg:bottom-5" : "bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-5"} ${coversHomeSearch ? "invisible pointer-events-none" : ""}`}
    >
      {open ? (
        <section
          aria-label="Stay support"
          className={`w-[min(24rem,calc(100vw-2rem))] overflow-auto rounded-3xl border bg-background p-4 shadow-xl ${stay ? "max-h-[calc(100dvh-11rem)]" : "max-h-[calc(100dvh-6rem)]"}`}
        >
          <header className="mb-3 flex items-center justify-between">
            <h2 className="text-xl font-bold">Stay support</h2>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Minimize chat"
              onClick={() => setOpen(false)}
            >
              <X />
            </Button>
          </header>
          <p className="mb-3 rounded-2xl bg-secondary p-4 text-sm">
            Hi there! Welcome to My Urban Staycation. How can we help you find your perfect stay
            today?
          </p>
          <p className="mb-3 text-xs text-muted-foreground">
            Leave a message and check back for a reply.
          </p>
          {chatUser ? (
            <>
              <label className="mb-3 flex min-h-10 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-5 accent-primary"
                  checked={alerts}
                  onChange={(event) => setAlerts(event.target.checked)}
                />
                Show message alerts in this tab until reload
              </label>
              <Inbox key={chatUser.id} userId={chatUser.id} compact />
              {chatUser.is_anonymous && (
                <Button variant="link" onClick={() => void signOut()}>
                  End guest session on this device
                </Button>
              )}
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              {!unavailable ? (
                <Button disabled={loading || busy} onClick={() => void guest()}>
                  Continue as guest
                </Button>
              ) : (
                <p role="status" className="text-sm">
                  Guest chat is unavailable. Sign in to send a request.
                </p>
              )}
              <Link
                className="text-sm font-semibold underline"
                to="/auth"
                search={{ redirect: "/account/messages" }}
                onClick={() => setOpen(false)}
              >
                Sign in
              </Link>
            </div>
          )}
        </section>
      ) : (
        <Button
          size="icon"
          className="relative size-12 rounded-full shadow-lg"
          disabled={loading}
          aria-label={`Open chat, ${count} unread`}
          onClick={() => setOpen(true)}
        >
          <MessageCircle className="size-6" />
          {count > 0 && (
            <span className="absolute -right-1 -top-1 rounded-full bg-navy px-2 text-xs text-white">
              {count}
            </span>
          )}
        </Button>
      )}
    </div>
  );
}
