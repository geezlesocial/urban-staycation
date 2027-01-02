import { z } from "zod";

const emailNotificationPreferencesSchema = z
  .object({
    reviewInvitationEmail: z.boolean(),
    unreadMessageEmail: z.boolean(),
    version: z.int().nonnegative(),
  })
  .strict();

export type EmailNotificationPreferences = z.infer<typeof emailNotificationPreferencesSchema>;

export function parseEmailNotificationPreferences(value: unknown): EmailNotificationPreferences {
  const parsed = emailNotificationPreferencesSchema.safeParse(value);
  if (!parsed.success) throw new Error("EMAIL_PREFERENCE_RESPONSE_INVALID");
  return parsed.data;
}
