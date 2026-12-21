import { useEffect, useRef, useState } from "react";
import { useMutation, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  attachmentName,
  type Send,
  type HistoryCursor,
  pageSize,
  messageAfter,
} from "@/lib/messages";
import {
  listMessages,
  sendMessage,
  changeThread,
  attachImage,
  downloadAttachment,
} from "@/lib/messages.functions";
import { useThreads } from "@/hooks/use-threads";

function useTyping(id: string, staff: boolean) {
  const [typing, setTyping] = useState(false);
  const channel = useRef<ReturnType<typeof supabase.channel> | null>(null);
  useEffect(() => {
    setTyping(false);
    if (!id || import.meta.env["VITE_PRIVATE_TYPING"] !== "true") return;
    let timer: ReturnType<typeof setTimeout>;
    const room = supabase
      .channel(`typing:${id}`, { config: { private: true } })
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        if (payload.staff === staff) return;
        setTyping(true);
        clearTimeout(timer);
        timer = setTimeout(() => setTyping(false), 2500);
      })
      .subscribe((status) => {
        channel.current = status === "SUBSCRIBED" ? room : null;
      });
    return () => {
      clearTimeout(timer);
      channel.current = null;
      void supabase.removeChannel(room);
    };
  }, [id, staff]);
  return {
    typing,
    signal: () => {
      void channel.current?.send({ type: "broadcast", event: "typing", payload: { staff } });
    },
  };
}

type Props = {
  userId: string;
  staff?: boolean;
  property?: string | undefined;
  reference?: string | undefined;
  compact?: boolean;
};
export function Inbox({ userId, staff = false, property, reference, compact = false }: Props) {
  const cache = useQueryClient();
  const threads = useThreads(userId, staff);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(property || reference ? "" : null);
  const [visible, setVisible] = useState(25);
  const [messageSearch, setMessageSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [body, setBody] = useState("");
  const [subject, setSubject] = useState(
    reference ? `Booking ${reference}` : property ? `Inquiry: ${property}` : "Stay support",
  );
  const pending = useRef<Send | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const thread = threads.data?.find((item) => item.id === selected);
  const id = thread?.id ?? "";
  const history = useInfiniteQuery({
    queryKey: ["history", userId, staff, id, messageSearch],
    initialPageParam: undefined as HistoryCursor,
    queryFn: ({ pageParam }) =>
      listMessages({ data: { id, staff, cursor: pageParam, search: messageSearch } }),
    getNextPageParam: (page) =>
      page.length === pageSize && page[0] ? { at: page[0].created_at, id: page[0].id } : undefined,
    enabled: !!id,
    gcTime: 0,
    refetchInterval: 15000,
  });
  const { typing, signal } = useTyping(id, staff);
  const refresh = () => {
    void cache.invalidateQueries({ queryKey: ["inbox", userId] });
    void cache.invalidateQueries({ queryKey: ["history", userId] });
  };
  const last = messageSearch ? undefined : history.data?.pages[0]?.at(-1)?.id;
  useEffect(() => {
    if (!last || !id) return;
    const mark = () => {
      if (document.hidden) return;
      void changeThread({ data: { id, staff, last, action: "read" } })
        .then(() => cache.invalidateQueries({ queryKey: ["inbox", userId, staff] }))
        .catch(() => toast.error("Read receipt unavailable"));
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
    return () => document.removeEventListener("visibilitychange", mark);
  }, [last, id, staff, cache, userId]);
  const send = useMutation({
    mutationFn: (data: Send) => sendMessage({ data }),
    onSuccess: (threadId) => {
      setSelected(threadId);
      setMessageSearch("");
      setFilter("all");
      setSearch("");
      setBody("");
      pending.current = null;
      refresh();
    },
    onError: () => toast.error("Not sent. Your message is still here — retry when connected."),
  });
  const update = useMutation({
    mutationFn: (action: "assign" | "release" | "resolve" | "reopen") =>
      changeThread({ data: { id, staff, action } }),
    onSuccess: refresh,
    onError: () => toast.error("Conversation not updated"),
  });
  const upload = useMutation({
    mutationFn: (file: File) => {
      const data = new FormData();
      data.set("file", file);
      data.set("id", id);
      data.set("staff", String(staff));
      return attachImage({ data });
    },
    onSuccess: refresh,
    onError: () => toast.error("Could not attach image. Check storage and file size."),
  });
  const select = (next: string) => {
    setSelected(next);
    setBody("");
    pending.current = null;
    setMessageSearch("");
  };
  if (threads.isPending) return <p role="status">Opening inbox…</p>;
  if (threads.isError)
    return (
      <p role="alert">
        Could not open inbox.{" "}
        <button className="underline" onClick={() => void threads.refetch()}>
          Retry
        </button>
      </p>
    );
  const matches = threads.data.filter(
    (item) =>
      item.subject.toLowerCase().includes(search.toLowerCase()) &&
      (filter === "all" || item.status === filter || (filter === "unread" && item.unread > 0)),
  );
  const otherRead = staff ? thread?.guest_last_read_at : thread?.staff_last_read_at;
  return (
    <div
      className={`grid min-w-0 gap-4 text-sm ${compact ? "" : "md:grid-cols-[minmax(12rem,1fr)_minmax(0,2fr)]"}`}
    >
      <div className="min-w-0 space-y-2">
        {!staff && (
          <Button variant="outline" disabled={send.isPending} onClick={() => select("")}>
            New conversation
          </Button>
        )}
        {threads.data.length > 0 && (
          <>
            <Input
              aria-label="Search conversations"
              placeholder="Search by subject"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setVisible(25);
              }}
            />
            <select
              aria-label="Filter conversations"
              className="w-full rounded border bg-background p-2"
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value);
                setVisible(25);
              }}
            >
              <option value="all">All conversations</option>
              <option value="open">Open</option>
              <option value="unread">Unread</option>
              <option value="resolved">Resolved</option>
            </select>
            <div className={`${compact ? "max-h-24" : "max-h-52 md:max-h-[60vh]"} overflow-auto`}>
              {matches.slice(0, visible).map((item) => (
                <button
                  key={item.id}
                  disabled={send.isPending}
                  onClick={() => select(item.id)}
                  aria-pressed={item.id === id}
                  className="block w-full rounded-xl p-3 text-left hover:bg-muted aria-pressed:bg-secondary"
                >
                  <strong className="block truncate">{item.subject}</strong>
                  {item.status}{" "}
                  {item.unread > 0 && (
                    <span className="font-bold text-primary">· {item.unread} unread</span>
                  )}
                  <span className="block text-xs text-muted-foreground">
                    {new Date(item.last_message_at).toLocaleString()}
                  </span>
                </button>
              ))}
              {matches.length > visible && (
                <Button variant="outline" onClick={() => setVisible(visible + 25)}>
                  More conversations
                </Button>
              )}
              {!matches.length && <p>No matches</p>}
            </div>
          </>
        )}
      </div>
      {!id && (staff || selected || (selected === null && threads.data.length > 0)) ? (
        <p role="status">
          {!threads.data.length
            ? "No conversations yet."
            : selected
              ? "Refreshing conversation access…"
              : "Choose a conversation to read messages."}
        </p>
      ) : (
        <section className="min-w-0 space-y-3 rounded-2xl border bg-card p-4">
          {id ? (
            <>
              <h2 className="break-words font-sans text-base font-bold">{thread?.subject}</h2>
              {staff && thread && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={thread.assigned_to === userId || update.isPending}
                    onClick={() => update.mutate("assign")}
                  >
                    {thread.assigned_to === userId
                      ? "Assigned to you"
                      : thread.assigned_to
                        ? "Take over"
                        : "Assign to me"}
                  </Button>
                  {thread.assigned_to === userId && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={update.isPending}
                      onClick={() => update.mutate("release")}
                    >
                      Return to queue
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={update.isPending}
                    onClick={() => update.mutate(thread.status === "open" ? "resolve" : "reopen")}
                  >
                    {thread.status === "open" ? "Resolve" : "Reopen"}
                  </Button>
                </div>
              )}
              <Input
                type="search"
                aria-label="Search messages"
                maxLength={100}
                placeholder="Search messages"
                value={messageSearch}
                onChange={(event) => setMessageSearch(event.target.value)}
              />
              <div
                ref={viewport}
                role="log"
                aria-label="Messages"
                className={`space-y-3 overflow-y-auto ${compact ? "max-h-48" : "max-h-[45vh]"}`}
              >
                {history.isPending ? (
                  <p>Loading messages…</p>
                ) : history.isError ? (
                  <p role="alert">
                    Could not open messages.{" "}
                    <button onClick={() => void history.refetch()}>Retry</button>
                  </p>
                ) : (
                  <>
                    {history.hasNextPage && (
                      <Button
                        variant="outline"
                        disabled={history.isFetching}
                        onClick={() => void history.fetchNextPage()}
                      >
                        {history.isFetchingNextPage ? "Loading…" : "Earlier messages"}
                      </Button>
                    )}
                    {!history.data.pages[0]?.length && <p>No messages found.</p>}
                    {history.data.pages
                      .slice()
                      .reverse()
                      .flat()
                      .map((message) => {
                        const own = message.sender_role === (staff ? "staff" : "guest");
                        return (
                          <div
                            key={message.id}
                            className={`w-fit max-w-[90%] rounded-2xl p-3 ${own ? "ml-auto bg-primary text-primary-foreground" : "bg-secondary"}`}
                          >
                            {attachmentName.test(message.body) ? (
                              <button
                                className="underline"
                                onClick={() =>
                                  void downloadAttachment({
                                    data: { id, staff, messageId: message.id },
                                  })
                                    .then((url) => window.location.assign(url))
                                    .catch(() => toast.error("Attachment unavailable"))
                                }
                              >
                                Download image
                              </button>
                            ) : (
                              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                                {message.body}
                              </p>
                            )}
                            <small className="block pt-1">
                              {own ? "You" : staff ? "Guest" : "Staff"} ·{" "}
                              {new Date(message.created_at).toLocaleString()}
                              {own && otherRead && !messageAfter(message.created_at, otherRead)
                                ? " · Read"
                                : ""}
                            </small>
                            {!attachmentName.test(message.body) &&
                              !(staff && thread?.status === "resolved") && (
                                <button
                                  type="button"
                                  disabled={send.isPending}
                                  className="min-h-9 text-xs underline"
                                  onClick={() => {
                                    const quote =
                                      "> " + message.body.replace(/\s+/g, " ").slice(0, 150) + "\n";
                                    if (quote.length + body.length > 4000)
                                      return void toast.error(
                                        "Shorten the message to include a quote.",
                                      );
                                    setBody(quote + body);
                                  }}
                                >
                                  Quote reply
                                </button>
                              )}
                          </div>
                        );
                      })}
                  </>
                )}
              </div>
              {typing && <p role="status">{staff ? "Guest" : "Staff"} is typing…</p>}
            </>
          ) : (
            <label>
              Subject
              <Input
                maxLength={150}
                value={subject}
                disabled={!!reference}
                onChange={(event) => setSubject(event.target.value)}
              />
            </label>
          )}
          {!(staff && thread?.status === "resolved") && (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!body.trim() || send.isPending) return;
                if (
                  !pending.current ||
                  pending.current.body !== body ||
                  pending.current.start?.subject !== (!id ? subject : undefined)
                )
                  pending.current = {
                    staff,
                    id: id || crypto.randomUUID(),
                    clientId: crypto.randomUUID(),
                    body,
                    ...(id ? {} : { start: { subject, reference } }),
                  };
                send.mutate(pending.current);
              }}
            >
              {!staff && !id && (
                <div className="flex flex-wrap gap-2">
                  {reference && (
                    <p className="w-full">
                      Send your request to the host. Your reservation stays unchanged until
                      confirmed.
                    </p>
                  )}
                  {(reference
                    ? [
                        "I would like to request early check-in.",
                        "I would like to request late check-out.",
                        "Please review a change to my dates, unit or guests.",
                        "Please advise on cancellation terms for this booking.",
                      ]
                    : [
                        "Which dates are available?",
                        "I need booking help.",
                        "Please reply when available.",
                      ]
                  ).map((reply) => (
                    <button
                      type="button"
                      key={reply}
                      className="rounded-full border px-3 py-2 text-xs"
                      disabled={send.isPending}
                      onClick={() => setBody(reply)}
                    >
                      {reply}
                    </button>
                  ))}
                </div>
              )}
              <Textarea
                aria-label="Message"
                required
                disabled={send.isPending}
                maxLength={4000}
                value={body}
                placeholder="Write a message…"
                onChange={(event) => {
                  setBody(event.target.value);
                  signal();
                }}
              />
              {id && import.meta.env["VITE_CHAT_ATTACHMENTS"] === "true" && (
                <label className="block text-xs">
                  Attach image (up to 5 MB)
                  <input
                    type="file"
                    disabled={upload.isPending}
                    accept="image/png,image/webp,image/jpeg"
                    className="block w-full py-2"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) upload.mutate(file);
                      event.target.value = "";
                    }}
                  />
                </label>
              )}
              {send.isPaused && (
                <p role="status">Offline. Waiting to send. Keep this conversation open.</p>
              )}
              {send.isError && <p role="alert">Message unsent. Retry with Send message.</p>}
              {upload.isPending && <p role="status">Uploading image…</p>}
              <Button disabled={send.isPending || !body.trim() || (!id && !subject.trim())}>
                {send.isPending ? "Sending…" : "Send message"}
              </Button>
            </form>
          )}
        </section>
      )}
    </div>
  );
}
