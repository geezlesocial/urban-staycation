import { z } from "zod";

export const supportPriority = ["low", "normal", "high", "urgent"] as const;
export const supportRoutingFilterSchema = z.object({
  search: z.string().trim().max(120),
  status: z.enum(["open", "resolved"]).or(z.literal("all")),
  assignment: z.enum(["all", "assigned", "unassigned"]),
  agentId: z.union([z.literal(""), z.uuid()]),
  priority: z.enum(supportPriority).or(z.literal("all")),
  sort: z.enum(["recent", "oldest", "priority"]),
  limit: z.int().min(1).max(250),
  offset: z.int().min(0).max(1_000_000),
});
export type SupportRoutingFilter = z.infer<typeof supportRoutingFilterSchema>;

const count = z.number().int().nonnegative();
export const supportAgentSchema = z.object({
  user_id: z.uuid(),
  display_name: z.string().min(1).max(120),
  role: z.enum(["support", "staff"]),
  open_conversations: count,
  unread_conversations: count,
});
export const routedConversationSchema = z.object({
  id: z.uuid(),
  subject: z.string().max(150),
  status: z.string().max(40),
  assigned_to: z.uuid().nullable(),
  priority: z.enum(supportPriority),
  escalated_at: z.iso.datetime({ offset: true }).nullable(),
  escalation_reason: z.string().nullable(),
  last_message_at: z.iso.datetime({ offset: true }),
  assigned_at: z.iso.datetime({ offset: true }).nullable(),
  assigned_name: z.string().nullable(),
  guest_last_read_at: z.iso.datetime({ offset: true }).nullable(),
  staff_last_read_at: z.iso.datetime({ offset: true }).nullable(),
  unread: count,
  total_count: count,
});
export const supportMetricsSchema = z.object({
  unassigned: count,
  assigned: count,
  open: count,
  resolved: count,
  unread: count,
  escalated: count,
  average_first_response_seconds: count.nullable(),
  average_resolution_seconds: count.nullable(),
});
export const assignmentEventSchema = z.object({
  id: z.number().int().positive(),
  event_type: z.string().max(40),
  actor_id: z.uuid().nullable(),
  actor_name: z.string().nullable(),
  previous_assignee: z.uuid().nullable(),
  previous_assignee_name: z.string().nullable(),
  next_assignee: z.uuid().nullable(),
  next_assignee_name: z.string().nullable(),
  previous_status: z.string().nullable(),
  next_status: z.string().nullable(),
  previous_priority: z.string().nullable(),
  next_priority: z.string().nullable(),
  reason: z.string().nullable(),
  created_at: z.iso.datetime({ offset: true }),
});
export const assignmentNotificationSchema = z.object({
  id: z.uuid(),
  conversation_id: z.uuid(),
  subject: z.string().max(150),
  notification_kind: z.enum(["assigned", "revoked"]),
  created_at: z.iso.datetime({ offset: true }),
  read_at: z.iso.datetime({ offset: true }).nullable(),
});
export const supportThreadStateSchema = z.object({
  assigned_to: z.uuid().nullable(),
  priority: z.enum(supportPriority),
  escalated_at: z.iso.datetime({ offset: true }).nullable(),
  escalation_reason: z.string().nullable(),
  assigned_at: z.iso.datetime({ offset: true }).nullable(),
});

export function supportRoutingEnabled(env: Record<string, string | undefined>, secure: boolean) {
  return secure && env["MANAGED_SUPPORT_ROUTING_RPC_READY"] === "true";
}

export function unreadLabel(countValue: number) {
  return countValue === 1 ? "1 unread conversation" : `${countValue} unread conversations`;
}

export function metricDuration(seconds: number | null) {
  if (seconds === null) return "Not enough tracked data";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
}
