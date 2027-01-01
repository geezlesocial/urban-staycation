import { z } from "zod";
import type { Tables } from "@/integrations/supabase/types";

export const threadSchema = z.object({ staff: z.boolean(), id: z.uuid() });
export const historySchema = threadSchema.extend({
  cursor: z.object({ at: z.iso.datetime({ offset: true }), id: z.uuid() }).optional(),
  search: z.string().trim().max(100).optional(),
});
export type HistoryCursor = z.infer<typeof historySchema>["cursor"];
export const pageSize = 50;
export const bookingSupportNotice =
  "This sends a request to the reservations team. Your booking stays unchanged, and no refund is issued, until the team confirms the next step.";
export const bookingSupportQuickReplies = [
  "Please review a change to my dates, unit or guests.",
  "I would like to request cancellation of this booking. Please confirm the applicable terms before processing.",
  "Please review whether this booking is eligible for a full or partial refund.",
  "I would like to request early check-in.",
  "I would like to request late check-out.",
] as const;
export function messageAfter(timestamp: string, receipt: string) {
  const micros = (value: string) =>
    Number((value.match(/\.(\d+)/)?.[1] ?? "").padEnd(6, "0").slice(3, 6));
  const difference = Date.parse(timestamp) - Date.parse(receipt);
  return difference > 0 || (difference === 0 && micros(timestamp) > micros(receipt));
}
export function canHandle(assignment: string | null, userId: string, role: string) {
  return assignment === userId || role === "owner" || role === "admin";
}
export const sendSchema = threadSchema.extend({
  clientId: z.uuid(),
  body: z.string().trim().min(1).max(4000),
  start: z
    .object({
      subject: z.string().trim().min(1).max(150),
      reference: z
        .string()
        .regex(/^MUS-[A-Z0-9]{8}$/)
        .optional(),
    })
    .optional(),
});
export type Send = z.infer<typeof sendSchema>;
export function unread(
  thread: Pick<Tables<"conversations">, "guest_last_read_at" | "staff_last_read_at">,
  messages: Pick<Tables<"messages">, "created_at" | "sender_role">[],
  staff: boolean,
) {
  const read = staff ? thread.staff_last_read_at : thread.guest_last_read_at;
  return messages.filter(
    (message) =>
      message.sender_role === (staff ? "guest" : "staff") &&
      (!read || messageAfter(message.created_at, read)),
  ).length;
}
export const attachmentName =
  /^attachment:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[a-f0-9-]{36}\.(?:jpg|png|webp))$/i;
export function privateAttachmentId(body: string) {
  const match =
    /^attachment:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(
      body,
    );
  return match?.[1] ?? null;
}
export function imageType(bytes: Uint8Array) {
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "jpg";
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value))
    return "png";
  const header = new TextDecoder().decode(bytes.slice(0, 12));
  if (header.startsWith("RIFF") && header.endsWith("WEBP")) return "webp";
  throw new Error("Choose a JPEG, PNG or WebP image.");
}
