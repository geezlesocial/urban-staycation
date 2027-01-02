import { checked, requireStaff, type Caller } from "./access.server";
import { everyPage } from "./pages.server";
import { currentPolicy, limitActions, securityEvent } from "./policy.server";
import {
  unread,
  attachmentName,
  privateAttachmentId,
  canHandle,
  type HistoryCursor,
  type Send,
} from "./messages";
import {
  privateAttachmentDownload,
  privateAttachmentsEnabled,
  uploadPrivateAttachment,
} from "./private-attachments.server";
import {
  assignmentEventSchema,
  assignmentNotificationSchema,
  routedConversationSchema,
  supportAgentSchema,
  supportMetricsSchema,
  supportRoutingEnabled,
  supportThreadStateSchema,
  type SupportRoutingFilter,
} from "./support-routing";

type SupportRpcClient = {
  rpc(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ data: unknown; error: { code?: string } | null }>;
};

async function supportRpc(caller: Caller, name: string, args: Record<string, unknown>) {
  const { data, error } = await (caller.supabase as unknown as SupportRpcClient).rpc(name, args);
  if (error) throw new Error("Support operation unavailable. Refresh and try again.");
  return data;
}

function supportRoutingReady() {
  return supportRoutingEnabled(process.env, currentPolicy().secure);
}

export async function loadSupportRouting(caller: Caller, filter: SupportRoutingFilter) {
  const role = await requireStaff(caller, "messages");
  if (role !== "owner" && role !== "admin")
    return { supervisor: false as const, ready: false as const };
  if (!supportRoutingReady()) return { supervisor: true as const, ready: false as const };
  limitActions("report", caller.userId, 60);
  const [agents, conversations, metrics] = await Promise.all([
    supportRpc(caller, "support_routing_agents", {}),
    supportRpc(caller, "support_routing_conversations", {
      p_search: filter.search || null,
      p_status: filter.status === "all" ? null : filter.status,
      p_assignment: filter.assignment,
      p_agent: filter.agentId || null,
      p_priority: filter.priority === "all" ? null : filter.priority,
      p_sort: filter.sort,
      p_limit: filter.limit,
      p_offset: filter.offset,
    }),
    supportRpc(caller, "support_routing_metrics", {}),
  ]);
  const metricRows = supportMetricsSchema.array().parse(metrics);
  if (!metricRows[0]) throw new Error("Support metrics unavailable.");
  return {
    supervisor: true as const,
    ready: true as const,
    agents: supportAgentSchema.array().parse(agents),
    conversations: routedConversationSchema.array().parse(conversations),
    metrics: metricRows[0],
  };
}

export async function assignmentHistory(caller: Caller, id: string) {
  const role = await requireStaff(caller, "messages");
  if (role !== "owner" && role !== "admin") throw new Error("Forbidden");
  if (!supportRoutingReady()) throw new Error("Support routing is not enabled.");
  await member(caller, true, id);
  return assignmentEventSchema
    .array()
    .parse(await supportRpc(caller, "support_assignment_history", { p_thread: id }));
}

export async function conversationRoutingState(caller: Caller, id: string) {
  await requireStaff(caller, "messages");
  if (!supportRoutingReady()) return null;
  await member(caller, true, id);
  const rows = supportThreadStateSchema
    .array()
    .parse(await supportRpc(caller, "support_conversation_routing_state", { p_thread: id }));
  if (!rows[0]) throw new Error("Conversation routing state unavailable.");
  return rows[0];
}

export async function assignmentNotifications(caller: Caller) {
  const role = await requireStaff(caller, "messages");
  if (role === "owner" || role === "admin" || !supportRoutingReady())
    return { ready: false as const, notifications: [] };
  return {
    ready: true as const,
    notifications: assignmentNotificationSchema
      .array()
      .parse(await supportRpc(caller, "my_support_assignment_notifications", { p_limit: 10 })),
  };
}

export async function markAssignmentNotificationRead(caller: Caller, notificationId: string) {
  const role = await requireStaff(caller, "messages");
  if (role === "owner" || role === "admin" || !supportRoutingReady())
    throw new Error("Notification unavailable.");
  await supportRpc(caller, "mark_support_assignment_notification_read", {
    p_notification: notificationId,
  });
}

export async function routeConversation(
  caller: Caller,
  id: string,
  expectedAssignee: string | null,
  targetId: string | null,
  reason: string,
) {
  const role = await requireStaff(caller, "messages");
  if (role !== "owner" && role !== "admin") throw new Error("Forbidden");
  if (!supportRoutingReady()) throw new Error("Support routing is not enabled.");
  await member(caller, true, id);
  limitActions("mutation", caller.userId, 60);
  await supportRpc(caller, "support_route_conversation", {
    p_thread: id,
    p_expected_assignee: expectedAssignee,
    p_target: targetId,
    p_reason: reason,
  });
  securityEvent("staff_write", targetId ? "conversation_route" : "conversation_unassign");
}

export async function setConversationPriority(
  caller: Caller,
  id: string,
  priority: string,
  reason: string,
) {
  const role = await requireStaff(caller, "messages");
  if (role !== "owner" && role !== "admin") throw new Error("Forbidden");
  if (!supportRoutingReady()) throw new Error("Support routing is not enabled.");
  await member(caller, true, id);
  limitActions("mutation", caller.userId, 60);
  await supportRpc(caller, "support_set_conversation_priority", {
    p_thread: id,
    p_priority: priority,
    p_reason: reason,
  });
  securityEvent("staff_write", "conversation_priority");
}

export async function manageEscalation(
  caller: Caller,
  id: string,
  action: "request" | "clear",
  reason: string,
) {
  const role = await requireStaff(caller, "messages");
  if (action === "clear" && role !== "owner" && role !== "admin") throw new Error("Forbidden");
  if (!supportRoutingReady()) throw new Error("Support routing is not enabled.");
  await member(caller, true, id);
  limitActions("mutation", caller.userId, 60);
  await supportRpc(caller, "support_manage_escalation", {
    p_thread: id,
    p_action: action,
    p_reason: reason,
  });
  securityEvent("staff_write", `conversation_escalation_${action}`);
}

async function member(caller: Caller, staff: boolean, id: string) {
  const role = staff ? await requireStaff(caller, "messages") : null;
  const thread = checked(
    await caller.supabase
      .from("conversations")
      .select("id,user_id,status,assigned_to,last_message_at")
      .eq("id", id)
      .single(),
  );
  if (role ? !canHandle(thread.assigned_to, caller.userId, role) : thread.user_id !== caller.userId)
    throw new Error("Forbidden");
  return thread;
}

export async function inbox(caller: Caller, staff: boolean) {
  const role = staff ? await requireStaff(caller, "messages") : null;
  const threads = await everyPage((first, last) => {
    let query = caller.supabase
      .from("conversations")
      .select(
        "id,subject,status,assigned_to,last_message_at,guest_last_read_at,staff_last_read_at",
        { count: "exact" },
      )
      .order("last_message_at", { ascending: false })
      .order("id")
      .range(first, last);
    if (!role) query = query.eq("user_id", caller.userId);
    else if (role !== "owner" && role !== "admin") query = query.eq("assigned_to", caller.userId);
    return query;
  });
  const result = [];
  for (let start = 0; start < threads.length; start += 40) {
    const batch = threads.slice(start, start + 40);
    const incoming = await everyPage((first, last) =>
      caller.supabase
        .from("messages")
        .select("id,conversation_id,created_at,sender_role", { count: "exact" })
        .in(
          "conversation_id",
          batch.map((thread) => thread.id),
        )
        .eq("sender_role", staff ? "guest" : "staff")
        .order("id")
        .range(first, last),
    );
    for (const thread of batch)
      result.push({
        ...thread,
        unread: unread(
          thread,
          incoming.filter((row) => row.conversation_id === thread.id),
          staff,
        ),
      });
  }
  return result;
}

export async function history(
  caller: Caller,
  staff: boolean,
  id: string,
  limit: number,
  cursor?: HistoryCursor,
  search?: string,
) {
  await member(caller, staff, id);
  let query = caller.supabase
    .from("messages")
    .select("id,body,sender_role,created_at")
    .eq("conversation_id", id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);
  if (cursor)
    query = query.or(
      `created_at.lt.${cursor.at},and(created_at.eq.${cursor.at},id.lt.${cursor.id})`,
    );
  if (search) query = query.ilike("body", `%${search.replace(/[\\%_]/g, "\\$&")}%`);
  const rows = checked(await query).reverse();
  if (process.env["VITE_CHAT_ATTACHMENTS"] !== "true" || !privateAttachmentsEnabled())
    return rows.map((message) => ({ ...message, attachmentStatus: "unavailable" as const }));
  const attachmentData = await supportRpc(caller, "list_private_attachments", {
    p_context_kind: "conversation",
    p_context_id: id,
  });
  if (!Array.isArray(attachmentData))
    throw new Error("Conversation attachment status is unavailable.");
  const statusById = new Map<string, { state: string; mimeType: string | null }>();
  for (const item of attachmentData) {
    if (
      item &&
      typeof item === "object" &&
      "id" in item &&
      typeof item.id === "string" &&
      "lifecycle_state" in item &&
      typeof item.lifecycle_state === "string"
    ) {
      const mimeType =
        "actual_mime_type" in item && typeof item.actual_mime_type === "string"
          ? item.actual_mime_type
          : null;
      statusById.set(item.id, { state: item.lifecycle_state, mimeType });
    }
  }
  return rows.map((message) => {
    const attachmentId = privateAttachmentId(message.body);
    const attachment = attachmentId ? statusById.get(attachmentId) : null;
    return {
      ...message,
      attachmentStatus: attachmentId ? (attachment?.state ?? "unavailable") : null,
      attachmentMimeType: attachment?.mimeType ?? null,
    };
  });
}

export async function send(caller: Caller, input: Send, upload = false) {
  const { id, staff, start, body, clientId } = input;
  limitActions("messages", caller.userId, 45);
  const db = caller.supabase;
  if (!upload && attachmentName.test(body)) throw new Error("Use the attachment picker.");
  if (start) {
    if (staff) throw new Error("Guests start conversations.");
    const booking = start.reference
      ? checked(
          await db
            .from("bookings")
            .select("id")
            .eq("reference", start.reference)
            .eq("user_id", caller.userId)
            .single(),
        )
      : null;
    const result = await db.from("conversations").insert({
      id,
      user_id: caller.userId,
      subject: booking ? `Booking ${start.reference}` : start.subject,
      booking_id: booking?.id ?? null,
    });
    if (result.error && result.error.code !== "23505")
      throw new Error("Could not open a conversation.");
  }
  const thread = await member(caller, staff, id);
  if (staff && thread.status !== "open") throw new Error("Reopen this conversation first.");
  const result = await db.from("messages").insert({
    conversation_id: id,
    sender_id: caller.userId,
    sender_role: staff ? "staff" : "guest",
    body,
    client_id: clientId,
  });
  if (result.error?.code === "23505") {
    const existing = checked(
      await db
        .from("messages")
        .select("body,sender_id,sender_role")
        .eq("conversation_id", id)
        .eq("client_id", clientId)
        .single(),
    );
    if (
      existing.sender_id === caller.userId &&
      existing.body === body &&
      existing.sender_role === (staff ? "staff" : "guest")
    )
      return id;
  }
  if (result.error) throw new Error("Message not sent. Please retry.");
  return id;
}

export async function updateThread(
  caller: Caller,
  staff: boolean,
  id: string,
  action: "read" | "assign" | "release" | "resolve" | "reopen",
  last?: string,
) {
  const thread = await member(caller, staff, id);
  const db = caller.supabase;
  // The managed access contract removes direct conversation UPDATE grants. Its
  // RPCs must be used once the operator has applied and verified that contract.
  const managed =
    currentPolicy().secure || process.env["MANAGED_CONVERSATION_RPC_READY"] === "true";
  if (action === "read" && last) {
    if (managed) {
      const { error } = await (
        db as unknown as {
          rpc(
            name: "mark_conversation_read",
            args: { p_thread: string; p_message: string },
          ): Promise<{ error: { code?: string } | null }>;
        }
      ).rpc("mark_conversation_read", { p_thread: id, p_message: last });
      if (error) throw new Error("Could not mark messages read.");
      return true;
    }
    const message = checked(
      await db
        .from("messages")
        .select("created_at")
        .eq("id", last)
        .eq("conversation_id", id)
        .single(),
    );
    const column = staff ? "staff_last_read_at" : "guest_last_read_at";
    const receipt = staff
      ? { staff_last_read_at: message.created_at }
      : { guest_last_read_at: message.created_at };
    const receiptQuery = db
      .from("conversations")
      .update(receipt)
      .eq("id", id)
      .or(`${column}.is.null,${column}.lt.${message.created_at}`);
    const { error } = await (thread.assigned_to
      ? receiptQuery.eq("assigned_to", thread.assigned_to)
      : receiptQuery.is("assigned_to", null));
    if (error) throw new Error("Could not mark messages read.");
  } else {
    if (!staff || action === "read") throw new Error("Forbidden");
    limitActions("mutation", caller.userId, 60);
    if (managed) {
      const { error } = await (
        db as unknown as {
          rpc(
            name: "manage_conversation",
            args: { p_thread: string; p_action: string },
          ): Promise<{ error: { code?: string } | null }>;
        }
      ).rpc("manage_conversation", { p_thread: id, p_action: action });
      if (error) throw new Error("Conversation changed. Refresh and try again.");
      securityEvent("staff_write", action);
      return true;
    }
    const fields =
      action === "assign"
        ? { assigned_to: caller.userId }
        : action === "release"
          ? { assigned_to: null }
          : { status: action === "resolve" ? "resolved" : "open" };
    const update = db.from("conversations").update(fields).eq("id", id).eq("status", thread.status);
    checked(
      await (
        thread.assigned_to
          ? update.eq("assigned_to", thread.assigned_to)
          : update.is("assigned_to", null)
      )
        .select("id")
        .single(),
    );
    securityEvent("staff_write", action);
  }
  return true;
}

export async function uploadChat(
  caller: Caller,
  id: string,
  staff: boolean,
  file: File,
  idempotencyKey: string,
) {
  if (process.env["VITE_CHAT_ATTACHMENTS"] !== "true" || !privateAttachmentsEnabled())
    throw new Error("Attachments disabled");
  await member(caller, staff, id);
  const attachment = await uploadPrivateAttachment(caller, {
    contextKind: "conversation",
    contextId: id,
    idempotencyKey,
    file,
  });
  if (!["quarantined", "inspecting", "available"].includes(attachment.state))
    throw new Error("Attachment upload is not in a reviewable state.");
  return send(
    caller,
    { id, staff, clientId: idempotencyKey, body: `attachment:${attachment.id}` },
    true,
  );
}
export async function downloadChatAttachment(
  caller: Caller,
  conversationId: string,
  messageId: string,
  attachmentId: string,
) {
  if (process.env["VITE_CHAT_ATTACHMENTS"] !== "true" || !privateAttachmentsEnabled())
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const message = checked(
    await caller.supabase
      .from("messages")
      .select("body")
      .eq("conversation_id", conversationId)
      .eq("id", messageId)
      .single(),
  );
  if (privateAttachmentId(message.body) !== attachmentId)
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  return privateAttachmentDownload(caller, attachmentId, "conversation");
}
