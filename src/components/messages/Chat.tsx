import { useState } from "react";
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
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const threads = useThreads(chatUser?.id ?? "", false);
  const count = threads.data?.reduce((total, thread) => total + thread.unread, 0) ?? 0;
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
      className={`fixed right-4 z-40 ${stay ? "bottom-40 md:bottom-24 lg:bottom-5" : "bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-5"}`}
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
