import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  attachmentName,
  privateAttachmentId,
  type Send,
  type HistoryCursor,
  pageSize,
  messageAfter,
  bookingSupportNotice,
  bookingSupportQuickReplies,
} from "@/lib/messages";
import {
  listMessages,
  sendMessage,
  changeThread,
  attachPrivateFile,
  getSupportRouting,
  getAssignmentHistory,
  getConversationRoutingState,
  getAssignmentNotifications,
  markAssignmentNotification,
  routeSupportConversation,
  updateSupportPriority,
  updateSupportEscalation,
} from "@/lib/messages.functions";
import { useThreads } from "@/hooks/use-threads";
import { metricDuration, supportPriority } from "@/lib/support-routing";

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

async function fetchConversationFile(
  conversationId: string,
  messageId: string,
  attachmentId: string,
) {
  const { data, error } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (error || !token) throw new Error("Sign in again to download this attachment.");
  const response = await fetch(
    `/api/private-attachments/${encodeURIComponent(conversationId)}/${encodeURIComponent(messageId)}/${encodeURIComponent(attachmentId)}`,
    { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", redirect: "error" },
  );
  if (!response.ok) throw new Error("Attachment is unavailable.");
  const blob = await response.blob();
  const contentDisposition = response.headers.get("content-disposition") ?? "";
  const filename = contentDisposition.match(/filename="([^"\\/]+)"/)?.[1] ?? "attachment";
  return { blob, filename };
}

async function downloadConversationFile(
  conversationId: string,
  messageId: string,
  attachmentId: string,
) {
  const { blob, filename } = await fetchConversationFile(conversationId, messageId, attachmentId);
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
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
  const [assignment, setAssignment] = useState("all");
  const [agentId, setAgentId] = useState("");
  const [priority, setPriority] = useState("all");
  const [routingSort, setRoutingSort] = useState("recent");
  const [status, setStatus] = useState("all");
  const [agentSearch, setAgentSearch] = useState("");
  const [assignmentTarget, setAssignmentTarget] = useState("");
  const [priorityTarget, setPriorityTarget] = useState("normal");
  const [operationReason, setOperationReason] = useState("");
  const [attachmentPreview, setAttachmentPreview] = useState<{
    messageId: string;
    filename: string;
    url: string;
  } | null>(null);
  const [subject, setSubject] = useState(
    reference ? `Booking ${reference}` : property ? `Inquiry: ${property}` : "Stay support",
  );
  const pending = useRef<Send | null>(null);
  const pendingFile = useRef<{ fingerprint: string; idempotencyKey: string } | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(
    () => () => {
      if (attachmentPreview) URL.revokeObjectURL(attachmentPreview.url);
    },
    [attachmentPreview],
  );
  const routing = useInfiniteQuery({
    queryKey: [
      "support-routing",
      userId,
      search,
      status,
      assignment,
      agentId,
      priority,
      routingSort,
    ],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      getSupportRouting({
        data: {
          search,
          status: status as "all" | "open" | "resolved",
          assignment: assignment as "all" | "assigned" | "unassigned",
          agentId,
          priority: priority as "all" | (typeof supportPriority)[number],
          sort: routingSort as "recent" | "oldest" | "priority",
          limit: 50,
          offset: pageParam,
        },
      }),
    getNextPageParam: (lastPage, pages) => {
      if (!lastPage.supervisor || !lastPage.ready) return undefined;
      const total = lastPage.conversations[0]?.total_count ?? 0;
      const nextOffset = pages.length * 50;
      return nextOffset < total ? nextOffset : undefined;
    },
    enabled: staff,
    refetchInterval: 30000,
    retry: 1,
  });
  const assignmentNotices = useQuery({
    queryKey: ["support-assignment-notifications", userId],
    queryFn: () => getAssignmentNotifications({ data: {} }),
    enabled: staff,
    refetchInterval: 30000,
    retry: 1,
  });
  const assignmentNotificationsReady = assignmentNotices.data?.ready === true;
  useEffect(() => {
    if (!staff || !assignmentNotificationsReady) return;
    const channel = supabase
      .channel(`support-assignment-notifications:${crypto.randomUUID()}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "support_assignment_notifications" } as never,
        () => {
          void cache.invalidateQueries({ queryKey: ["support-assignment-notifications", userId] });
          void cache.invalidateQueries({ queryKey: ["inbox", userId] });
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [staff, assignmentNotificationsReady, cache, userId]);
  const routingPage = routing.data?.pages[0];
  const supervisorRouting = useMemo(() => {
    if (!routingPage?.supervisor || !routingPage.ready) return undefined;
    return {
      ...routingPage,
      conversations:
        routing.data?.pages.flatMap((page) =>
          page.supervisor && page.ready ? page.conversations : [],
        ) ?? [],
    };
  }, [routing.data, routingPage]);
  const displayedThreads = supervisorRouting?.conversations ?? threads.data ?? [];
  const thread = displayedThreads.find((item) => item.id === selected);
  // Keep a customer-selected thread open while the inbox list refreshes. The server
  // rechecks membership for every history and send request, so a stale list cannot
  // grant access; dropping selection here can hide a persisted live reply.
  const id = thread?.id ?? (!staff && selected ? selected : "");
  const historyEvents = useQuery({
    queryKey: ["assignment-history", userId, id],
    queryFn: () => getAssignmentHistory({ data: { id, staff: true } }),
    enabled: !!id && !!supervisorRouting,
    refetchInterval: 30000,
  });
  const routingState = useQuery({
    queryKey: ["conversation-routing-state", userId, id],
    queryFn: () => getConversationRoutingState({ data: { id, staff: true } }),
    enabled: !!id && staff,
    refetchInterval: 30000,
  });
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
    refetchIntervalInBackground: true,
  });
  const { typing, signal } = useTyping(id, staff);
  const refreshRelated = () => {
    void cache.invalidateQueries({ queryKey: ["history", userId] });
    void cache.invalidateQueries({ queryKey: ["support-routing", userId] });
    void cache.invalidateQueries({ queryKey: ["support-assignment-notifications", userId] });
    void cache.invalidateQueries({ queryKey: ["assignment-history", userId] });
    void cache.invalidateQueries({ queryKey: ["conversation-routing-state", userId] });
  };
  const refresh = () => {
    void cache.invalidateQueries({ queryKey: ["inbox", userId] });
    refreshRelated();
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
    onSuccess: async (threadId) => {
      setMessageSearch("");
      setFilter("all");
      setSearch("");
      setBody("");
      pending.current = null;
      const inboxKey = ["inbox", userId, staff] as const;
      await cache.invalidateQueries({ queryKey: inboxKey, exact: true });
      const refreshedThreads = cache.getQueryData<{ id: string }[]>(inboxKey);
      setSelected(threadId);
      if (!refreshedThreads?.some((item) => item.id === threadId))
        toast.info("Message sent. The conversation list is still syncing.");
      refreshRelated();
    },
    onError: () => toast.error("Not sent. Your message is still here — retry when connected."),
  });
  const update = useMutation({
    mutationFn: (action: "assign" | "release" | "resolve" | "reopen") =>
      changeThread({ data: { id, staff, action } }),
    onSuccess: refresh,
    onError: () => toast.error("Conversation not updated"),
  });
  const route = useMutation({
    mutationFn: () =>
      routeSupportConversation({
        data: {
          id,
          staff: true,
          expectedAssignee: thread?.assigned_to ?? null,
          targetId: assignmentTarget || null,
          reason: operationReason,
        },
      }),
    onSuccess: () => {
      setOperationReason("");
      toast.success(
        assignmentTarget
          ? "Conversation assigned"
          : "Conversation returned to the supervisor queue",
      );
      refresh();
    },
    onError: () =>
      toast.error("Assignment was not changed. Refresh and verify the agent and conversation."),
  });
  const changePriority = useMutation({
    mutationFn: (next: (typeof supportPriority)[number]) =>
      updateSupportPriority({ data: { id, staff: true, priority: next, reason: operationReason } }),
    onSuccess: () => {
      setOperationReason("");
      toast.success("Conversation priority updated");
      refresh();
    },
    onError: () => toast.error("Priority was not changed. Refresh and try again."),
  });
  const escalation = useMutation({
    mutationFn: (action: "request" | "clear") =>
      updateSupportEscalation({ data: { id, staff: true, action, reason: operationReason } }),
    onSuccess: () => {
      setOperationReason("");
      toast.success("Supervisor escalation updated");
      refresh();
    },
    onError: () => toast.error("Escalation was not changed. Refresh and try again."),
  });
  const markNotification = useMutation({
    mutationFn: (notificationId: string) =>
      markAssignmentNotification({ data: { id: notificationId } }),
    onSuccess: refresh,
    onError: () => toast.error("Assignment notification could not be marked as read."),
  });
  const upload = useMutation({
    mutationFn: ({ file, idempotencyKey }: { file: File; idempotencyKey: string }) => {
      const data = new FormData();
      data.set("file", file);
      data.set("id", id);
      data.set("staff", String(staff));
      data.set("idempotencyKey", idempotencyKey);
      return attachPrivateFile({ data });
    },
    onSuccess: () => {
      pendingFile.current = null;
      refresh();
      toast.success("Attachment uploaded to private security review.");
    },
    onError: () => toast.error("Upload did not finish. Select the same file to retry safely."),
  });
  const select = (next: string) => {
    setSelected(next);
    const nextThread = displayedThreads.find((item) => item.id === next);
    setAssignmentTarget(nextThread?.assigned_to ?? "");
    setPriorityTarget(nextThread && "priority" in nextThread ? nextThread.priority : "normal");
    setOperationReason("");
    setBody("");
    pending.current = null;
    setMessageSearch("");
  };
  useEffect(() => {
    if (!selected) return;
    const supervisorLoaded =
      routingPage?.supervisor === true && routingPage.ready === true
        ? supervisorRouting
        : undefined;
    const accessLost = staff && threads.isError;
    const noLongerVisible =
      staff &&
      ((threads.isSuccess &&
        !supervisorLoaded &&
        !threads.data?.some((item) => item.id === selected)) ||
        (!!supervisorLoaded &&
          !supervisorLoaded.conversations.some((item) => item.id === selected)));
    if (accessLost || noLongerVisible) {
      cache.removeQueries({ queryKey: ["history", userId, staff, selected] });
      setSelected(null);
      setBody("");
      pending.current = null;
    }
  }, [
    selected,
    staff,
    threads.isError,
    threads.isSuccess,
    threads.data,
    supervisorRouting,
    routingPage,
    cache,
    userId,
  ]);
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
  const matches = displayedThreads.filter(
    (item) =>
      item.subject.toLowerCase().includes(search.toLowerCase()) &&
      (filter === "all" || item.status === filter || (filter === "unread" && item.unread > 0)),
  );
  const visibleMatches = supervisorRouting ? matches : matches.slice(0, visible);
  const totalMatches = supervisorRouting?.conversations[0]?.total_count ?? matches.length;
  const availableAgents =
    supervisorRouting?.agents.filter((agent) =>
      agent.display_name.toLowerCase().includes(agentSearch.toLowerCase()),
    ) ?? [];
  const otherRead = staff ? thread?.guest_last_read_at : thread?.staff_last_read_at;
  return (
    <div
      className={`grid min-w-0 gap-4 text-sm ${compact ? "" : "md:grid-cols-[minmax(12rem,1fr)_minmax(0,2fr)]"}`}
    >
      {staff && routingPage?.supervisor && !routingPage.ready && (
        <p
          className="col-span-full rounded-xl border border-amber-300 bg-amber-50 p-3"
          role="status"
        >
          Secure supervisor routing is disabled in this environment. Apply and verify the managed
          support-routing contract, then enable the server-side readiness setting before routing
          conversations to named agents.
        </p>
      )}
      {staff && routing.isError && (
        <p className="col-span-full rounded-xl border border-destructive/30 p-3" role="alert">
          Supervisor routing data is unavailable. The existing inbox remains available; retry the
          routing request after checking the managed database deployment.
          <Button
            className="ml-2"
            variant="outline"
            size="sm"
            onClick={() => void routing.refetch()}
          >
            Retry routing
          </Button>
        </p>
      )}
      {staff &&
        (assignmentNotices.data?.notifications.some((notice) => !notice.read_at) ?? false) && (
          <section
            className="col-span-full space-y-2 rounded-xl border bg-card p-3"
            aria-label="New support assignments"
          >
            <h2 className="font-semibold">New assignments</h2>
            {assignmentNotices.data?.notifications
              ?.filter((notice) => !notice.read_at)
              .map((notice) => (
                <Button
                  key={notice.id}
                  type="button"
                  variant="outline"
                  className="mr-2 max-w-full"
                  disabled={markNotification.isPending}
                  onClick={() => {
                    if (notice.notification_kind === "assigned") select(notice.conversation_id);
                    markNotification.mutate(notice.id);
                  }}
                >
                  {notice.notification_kind === "assigned"
                    ? `Open assigned conversation: ${notice.subject}`
                    : `Assignment ended: ${notice.subject}`}
                </Button>
              ))}
          </section>
        )}
      {supervisorRouting && (
        <section
          className="col-span-full space-y-3 rounded-2xl border bg-card p-4"
          aria-label="Support operations overview"
        >
          <div>
            <h2 className="font-semibold">Support operations</h2>
            <p className="text-xs text-muted-foreground">
              Counts use all authorized conversations. First response uses the first staff reply
              after the first guest message. Resolution time includes only conversations with a
              recorded resolution event since the managed routing contract was applied.
            </p>
          </div>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
            {[
              ["Unassigned", supervisorRouting.metrics.unassigned],
              ["Assigned", supervisorRouting.metrics.assigned],
              ["Open", supervisorRouting.metrics.open],
              ["Resolved", supervisorRouting.metrics.resolved],
              ["Unread", supervisorRouting.metrics.unread],
              ["Escalated", supervisorRouting.metrics.escalated],
              [
                "Avg. first response",
                metricDuration(supervisorRouting.metrics.average_first_response_seconds),
              ],
              [
                "Avg. resolution",
                metricDuration(supervisorRouting.metrics.average_resolution_seconds),
              ],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-lg bg-secondary/60 p-2">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="space-y-1">
            <h3 className="text-sm font-medium">Eligible agents and workload</h3>
            {supervisorRouting.agents.length ? (
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {supervisorRouting.agents.map((agent) => (
                  <li key={agent.user_id} className="rounded-lg border p-2">
                    <span className="font-medium">{agent.display_name}</span>
                    <span className="ml-2 text-xs text-muted-foreground">{agent.role}</span>
                    <span className="block text-xs text-muted-foreground">
                      {agent.open_conversations} open · {agent.unread_conversations} unread
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p role="status">
                No eligible support agents. Agents need an active global support or staff role,
                confirmed email and verified TOTP.
              </p>
            )}
          </div>
        </section>
      )}
      <div className="min-w-0 space-y-2">
        {!staff && (
          <Button variant="outline" disabled={send.isPending} onClick={() => select("")}>
            New conversation
          </Button>
        )}
        {(displayedThreads.length > 0 || supervisorRouting) && (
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
            {supervisorRouting && (
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-xs">Queue</span>
                  <select
                    aria-label="Filter assignment status"
                    className="w-full rounded border bg-background p-2"
                    value={assignment}
                    onChange={(event) => setAssignment(event.target.value)}
                  >
                    <option value="all">All assignments</option>
                    <option value="unassigned">Supervisor queue</option>
                    <option value="assigned">Assigned</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-xs">Conversation status</span>
                  <select
                    aria-label="Filter support conversation status"
                    className="w-full rounded border bg-background p-2"
                    value={status}
                    onChange={(event) => setStatus(event.target.value)}
                  >
                    <option value="all">All statuses</option>
                    <option value="open">Open</option>
                    <option value="resolved">Resolved</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-xs">Assigned agent</span>
                  <select
                    aria-label="Filter by support agent"
                    className="w-full rounded border bg-background p-2"
                    value={agentId}
                    onChange={(event) => setAgentId(event.target.value)}
                  >
                    <option value="">All agents</option>
                    {supervisorRouting.agents.map((agent) => (
                      <option key={agent.user_id} value={agent.user_id}>
                        {agent.display_name} · {agent.role}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-xs">Priority</span>
                  <select
                    aria-label="Filter by conversation priority"
                    className="w-full rounded border bg-background p-2"
                    value={priority}
                    onChange={(event) => setPriority(event.target.value)}
                  >
                    <option value="all">All priorities</option>
                    {supportPriority.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-xs">Sort conversations</span>
                  <select
                    aria-label="Sort support conversations"
                    className="w-full rounded border bg-background p-2"
                    value={routingSort}
                    onChange={(event) => setRoutingSort(event.target.value)}
                  >
                    <option value="recent">Most recent</option>
                    <option value="oldest">Oldest activity</option>
                    <option value="priority">Highest priority</option>
                  </select>
                </label>
              </div>
            )}
            <div className={`${compact ? "max-h-24" : "max-h-52 md:max-h-[60vh]"} overflow-auto`}>
              {visibleMatches.map((item) => (
                <button
                  key={item.id}
                  disabled={send.isPending}
                  onClick={() => select(item.id)}
                  aria-pressed={item.id === id}
                  className="block w-full rounded-xl p-3 text-left hover:bg-muted aria-pressed:bg-secondary"
                >
                  <strong className="block truncate">{item.subject}</strong>
                  {item.status}{" "}
                  {supervisorRouting && "priority" in item && (
                    <span className="ml-1 rounded bg-secondary px-1.5 py-0.5 text-xs">
                      {item.priority}
                    </span>
                  )}
                  {supervisorRouting && "escalated_at" in item && item.escalated_at && (
                    <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-950">
                      Escalated
                    </span>
                  )}
                  {supervisorRouting && "assigned_name" in item && item.assigned_name && (
                    <span className="block text-xs text-muted-foreground">
                      Assigned: {item.assigned_name}
                    </span>
                  )}
                  {item.unread > 0 && (
                    <span className="font-bold text-primary">· {item.unread} unread</span>
                  )}
                  <span className="block text-xs text-muted-foreground">
                    {new Date(item.last_message_at).toLocaleString()}
                  </span>
                </button>
              ))}
              {(supervisorRouting ? routing.hasNextPage : visible < totalMatches) && (
                <Button
                  variant="outline"
                  disabled={routing.isFetchingNextPage}
                  onClick={() => {
                    if (supervisorRouting) void routing.fetchNextPage();
                    else setVisible(visible + 25);
                  }}
                >
                  {routing.isFetchingNextPage ? "Loading conversations…" : "More conversations"}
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
              <h2 className="break-words font-sans text-base font-bold">
                {thread?.subject ?? (!staff ? subject : "Conversation")}
              </h2>
              {staff && thread && !supervisorRouting && (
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
                </div>
              )}
              {staff && thread && (
                <div className="flex flex-wrap items-center gap-2">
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
              {supervisorRouting && thread && "priority" in thread && (
                <section
                  className="space-y-3 rounded-xl border bg-secondary/30 p-3"
                  aria-label="Conversation routing and priority"
                >
                  <div>
                    <p className="font-medium">Assignment</p>
                    <p className="text-xs text-muted-foreground">
                      {thread.assigned_to
                        ? `Assigned to ${thread.assigned_name || "eligible support agent"}${thread.assigned_at ? ` since ${new Date(thread.assigned_at).toLocaleString()}` : ""}`
                        : "In the supervisor queue"}
                    </p>
                  </div>
                  <label className="block space-y-1">
                    <span className="text-xs">Search eligible agents</span>
                    <Input
                      aria-label="Search eligible support agents"
                      value={agentSearch}
                      onChange={(event) => setAgentSearch(event.target.value)}
                      placeholder="Filter agents by name"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs">Assign conversation</span>
                    <select
                      aria-label="Assign conversation to a support agent"
                      className="w-full rounded border bg-background p-2"
                      value={assignmentTarget}
                      onChange={(event) => setAssignmentTarget(event.target.value)}
                    >
                      <option value="">Supervisor queue (unassigned)</option>
                      {availableAgents.map((agent) => (
                        <option key={agent.user_id} value={agent.user_id}>
                          {agent.display_name} · {agent.role} · {agent.open_conversations} open
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs">Reason for assignment or priority change</span>
                    <Input
                      aria-label="Support operation reason"
                      maxLength={500}
                      minLength={3}
                      value={operationReason}
                      onChange={(event) => setOperationReason(event.target.value)}
                      placeholder="Add a short operational reason"
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={
                        route.isPending ||
                        operationReason.trim().length < 3 ||
                        assignmentTarget === (thread.assigned_to ?? "")
                      }
                      onClick={() => {
                        const targetName = availableAgents.find(
                          (agent) => agent.user_id === assignmentTarget,
                        )?.display_name;
                        const action = assignmentTarget
                          ? `assign this conversation to ${targetName || "the selected support agent"}`
                          : "return this conversation to the supervisor queue";
                        if (
                          window.confirm(
                            `Confirm: ${action}? This operation will be recorded in the audit history.`,
                          )
                        )
                          route.mutate();
                      }}
                    >
                      {route.isPending
                        ? "Saving…"
                        : assignmentTarget
                          ? "Save assignment"
                          : "Return to supervisor queue"}
                    </Button>
                    <label className="sr-only" htmlFor="support-priority">
                      Conversation priority
                    </label>
                    <select
                      id="support-priority"
                      aria-label="Conversation priority"
                      className="rounded border bg-background px-2"
                      value={priorityTarget}
                      onChange={(event) => setPriorityTarget(event.target.value)}
                    >
                      {supportPriority.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={
                        changePriority.isPending ||
                        operationReason.trim().length < 3 ||
                        priorityTarget === thread.priority
                      }
                      onClick={() => {
                        if (
                          window.confirm(
                            `Change this conversation's priority to ${priorityTarget}? This operation will be recorded in the audit history.`,
                          )
                        )
                          changePriority.mutate(priorityTarget as (typeof supportPriority)[number]);
                      }}
                    >
                      {changePriority.isPending ? "Saving…" : "Update priority"}
                    </Button>
                    {thread.escalated_at && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={escalation.isPending || operationReason.trim().length < 3}
                        onClick={() => {
                          if (
                            window.confirm(
                              "Clear this supervisor escalation? The action will be recorded in the audit history.",
                            )
                          )
                            escalation.mutate("clear");
                        }}
                      >
                        Clear escalation
                      </Button>
                    )}
                  </div>
                  {thread.escalated_at && (
                    <p className="rounded-lg bg-amber-100 p-2 text-amber-950" role="status">
                      Escalated {new Date(thread.escalated_at).toLocaleString()}
                      {thread.escalation_reason ? `: ${thread.escalation_reason}` : ""}
                    </p>
                  )}
                  <div>
                    <h3 className="text-sm font-medium">Assignment and operations history</h3>
                    {historyEvents.isPending ? (
                      <p role="status">Loading history…</p>
                    ) : historyEvents.isError ? (
                      <p role="alert">
                        History unavailable.{" "}
                        <button className="underline" onClick={() => void historyEvents.refetch()}>
                          Retry
                        </button>
                      </p>
                    ) : historyEvents.data?.length ? (
                      <ol className="max-h-40 space-y-1 overflow-y-auto text-xs">
                        {historyEvents.data.map((event) => (
                          <li key={event.id} className="border-t pt-1">
                            <span className="font-medium">
                              {event.event_type.replaceAll("_", " ")}
                            </span>
                            {event.actor_name ? ` · ${event.actor_name}` : ""}
                            {event.previous_assignee_name || event.next_assignee_name
                              ? ` · ${event.previous_assignee_name || "Supervisor queue"} → ${event.next_assignee_name || "Supervisor queue"}`
                              : ""}
                            {event.reason ? ` · ${event.reason}` : ""}
                            <time
                              className="block text-muted-foreground"
                              dateTime={event.created_at}
                            >
                              {new Date(event.created_at).toLocaleString()}
                            </time>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="text-xs text-muted-foreground">No recorded operations yet.</p>
                    )}
                  </div>
                </section>
              )}
              {staff && !supervisorRouting && routingState.data && (
                <div className="space-y-2 rounded-xl border bg-secondary/30 p-3">
                  <p className="text-xs text-muted-foreground">
                    Priority: {routingState.data.priority}
                    {routingState.data.assigned_at
                      ? ` · Assigned since ${new Date(routingState.data.assigned_at).toLocaleString()}`
                      : ""}
                  </p>
                  {routingState.data.escalated_at ? (
                    <p className="text-xs" role="status">
                      Supervisor escalation requested{" "}
                      {new Date(routingState.data.escalated_at).toLocaleString()}
                      {routingState.data.escalation_reason
                        ? `: ${routingState.data.escalation_reason}`
                        : ""}
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <Input
                        aria-label="Reason for supervisor escalation"
                        maxLength={500}
                        value={operationReason}
                        onChange={(event) => setOperationReason(event.target.value)}
                        placeholder="Why does this need supervisor review?"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={escalation.isPending || operationReason.trim().length < 3}
                        onClick={() => escalation.mutate("request")}
                      >
                        {escalation.isPending ? "Sending…" : "Request supervisor review"}
                      </Button>
                    </div>
                  )}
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
                              privateAttachmentId(message.body) &&
                              message.attachmentStatus === "available" ? (
                                <div className="grid gap-2">
                                  <div className="flex flex-wrap gap-2">
                                    {message.attachmentMimeType?.startsWith("image/") && (
                                      <button
                                        type="button"
                                        className="min-h-9 underline"
                                        onClick={() =>
                                          void fetchConversationFile(
                                            id,
                                            message.id,
                                            privateAttachmentId(message.body)!,
                                          )
                                            .then(({ blob, filename }) => {
                                              setAttachmentPreview((previous) => {
                                                if (previous) URL.revokeObjectURL(previous.url);
                                                return {
                                                  messageId: message.id,
                                                  filename,
                                                  url: URL.createObjectURL(blob),
                                                };
                                              });
                                            })
                                            .catch(() =>
                                              toast.error("Attachment preview unavailable"),
                                            )
                                        }
                                      >
                                        Preview image
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      className="min-h-9 underline"
                                      onClick={() =>
                                        void downloadConversationFile(
                                          id,
                                          message.id,
                                          privateAttachmentId(message.body)!,
                                        ).catch(() => toast.error("Attachment unavailable"))
                                      }
                                    >
                                      Download attachment
                                    </button>
                                  </div>
                                  {attachmentPreview?.messageId === message.id && (
                                    <figure className="space-y-2">
                                      <img
                                        src={attachmentPreview.url}
                                        alt={`Private conversation image: ${attachmentPreview.filename}`}
                                        className="max-h-72 max-w-full rounded object-contain"
                                      />
                                      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                        <span className="break-all">
                                          {attachmentPreview.filename}
                                        </span>
                                        <button
                                          type="button"
                                          className="min-h-9 underline"
                                          onClick={() => setAttachmentPreview(null)}
                                        >
                                          Close preview
                                        </button>
                                      </figcaption>
                                    </figure>
                                  )}
                                </div>
                              ) : (
                                <p role="status" className="text-sm">
                                  {privateAttachmentId(message.body)
                                    ? message.attachmentStatus === "quarantined" ||
                                      message.attachmentStatus === "inspecting"
                                      ? "Attachment is awaiting security inspection."
                                      : "Attachment is unavailable until security inspection is accepted."
                                    : "This older attachment is unavailable under the private document controls."}
                                </p>
                              )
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
                  {reference && <p className="w-full">{bookingSupportNotice}</p>}
                  {(reference
                    ? bookingSupportQuickReplies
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
                  Attach private image or PDF (up to 5 MB)
                  <input
                    type="file"
                    disabled={upload.isPending}
                    aria-label="Choose a private conversation attachment"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    capture="environment"
                    className="block w-full py-2"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) {
                        const fingerprint = `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
                        if (pendingFile.current?.fingerprint !== fingerprint)
                          pendingFile.current = {
                            fingerprint,
                            idempotencyKey: crypto.randomUUID(),
                          };
                        upload.mutate({ file, idempotencyKey: pendingFile.current.idempotencyKey });
                      }
                      event.target.value = "";
                    }}
                  />
                </label>
              )}
              {send.isPaused && (
                <p role="status">Offline. Waiting to send. Keep this conversation open.</p>
              )}
              {send.isError && <p role="alert">Message unsent. Retry with Send message.</p>}
              {upload.isPending && (
                <p role="status">
                  Uploading, verifying stored bytes, and placing the file in quarantine…
                </p>
              )}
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
