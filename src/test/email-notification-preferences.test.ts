import { describe, expect, it } from "vitest";
import { parseEmailNotificationPreferences } from "../lib/email-notification-preferences";

describe("email notification preference response", () => {
  it("accepts the versioned, account-scoped response", () => {
    expect(
      parseEmailNotificationPreferences({
        reviewInvitationEmail: false,
        unreadMessageEmail: true,
        version: 3,
      }),
    ).toEqual({ reviewInvitationEmail: false, unreadMessageEmail: true, version: 3 });
  });

  it("rejects malformed or unexpected fields", () => {
    expect(() => parseEmailNotificationPreferences({ reviewInvitationEmail: true })).toThrow(
      "EMAIL_PREFERENCE_RESPONSE_INVALID",
    );
    expect(() =>
      parseEmailNotificationPreferences({
        reviewInvitationEmail: true,
        unreadMessageEmail: true,
        version: 1,
        recipientEmail: "private@example.test",
      }),
    ).toThrow("EMAIL_PREFERENCE_RESPONSE_INVALID");
  });
});
