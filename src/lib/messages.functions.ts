import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { threadSchema, sendSchema, historySchema, pageSize } from "./messages";
import {
  inbox,
  history,
  send,
  updateThread,
  uploadChat,
  getAttachment,
  loadSupportRouting,
  assignmentHistory,
  conversationRoutingState,
  assignmentNotifications,
  markAssignmentNotificationRead,
  routeConversation,
  setConversationPriority,
  manageEscalation,
} from "./messages.server";
import { supportPriority, supportRoutingFilterSchema } from "./support-routing";

export const listThreads = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ staff: z.boolean() }))
  .handler(({ context, data }) => inbox(context, data.staff));
export const listMessages = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(historySchema)
  .handler(({ context, data }) =>
    history(context, data.staff, data.id, pageSize, data.cursor, data.search),
  );
export const sendMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(sendSchema)
  .handler(({ context, data }) => send(context, data));
export const changeThread = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    threadSchema.extend({
      action: z.enum(["read", "assign", "release", "resolve", "reopen"]),
      last: z.uuid().optional(),
    }),
  )
  .handler(({ context, data }) =>
    updateThread(context, data.staff, data.id, data.action, data.last),
  );
export const downloadAttachment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(threadSchema.extend({ messageId: z.uuid() }))
  .handler(({ context, data }) => getAttachment(context, data.id, data.staff, data.messageId));
export const attachImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((value: FormData) => z.instanceof(FormData).parse(value))
  .handler(({ context, data }) =>
    uploadChat(
      context,
      z.uuid().parse(data.get("id")),
      data.get("staff") === "true",
      z.instanceof(File).parse(data.get("file")),
    ),
  );

export const getSupportRouting = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(supportRoutingFilterSchema)
  .handler(({ context, data }) => loadSupportRouting(context, data));

export const getAssignmentHistory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(threadSchema)
  .handler(({ context, data }) => assignmentHistory(context, data.id));

export const getConversationRoutingState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(threadSchema)
  .handler(({ context, data }) => conversationRoutingState(context, data.id));

export const getAssignmentNotifications = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({}))
  .handler(({ context }) => assignmentNotifications(context));

export const markAssignmentNotification = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ id: z.uuid() }))
  .handler(({ context, data }) => markAssignmentNotificationRead(context, data.id));

export const routeSupportConversation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    threadSchema.extend({
      expectedAssignee: z.uuid().nullable(),
      targetId: z.uuid().nullable(),
      reason: z.string().trim().min(3).max(500),
    }),
  )
  .handler(({ context, data }) =>
    routeConversation(context, data.id, data.expectedAssignee, data.targetId, data.reason),
  );

export const updateSupportPriority = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    threadSchema.extend({
      priority: z.enum(supportPriority),
      reason: z.string().trim().min(3).max(500),
    }),
  )
  .handler(({ context, data }) =>
    setConversationPriority(context, data.id, data.priority, data.reason),
  );

export const updateSupportEscalation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    threadSchema.extend({
      action: z.enum(["request", "clear"]),
      reason: z.string().trim().min(3).max(500),
    }),
  )
  .handler(({ context, data }) => manageEscalation(context, data.id, data.action, data.reason));
