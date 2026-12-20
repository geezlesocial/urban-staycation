import { z } from "zod";
import type { Tables } from "@/integrations/supabase/types";

export const threadSchema = z.object({ staff: z.boolean(), id: z.uuid() });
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
      (!read || Date.parse(message.created_at) > Date.parse(read)),
  ).length;
}
export const attachmentName = /^attachment:([a-f0-9-]{36}\.(?:jpg|png|webp))$/;
export function imageType(bytes: Uint8Array) {
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "jpg";
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value))
    return "png";
  const header = new TextDecoder().decode(bytes.slice(0, 12));
  if (header.startsWith("RIFF") && header.endsWith("WEBP")) return "webp";
  throw new Error("Choose a JPEG, PNG or WebP image.");
}
