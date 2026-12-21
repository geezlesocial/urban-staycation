import { describe, expect, it, vi } from "vitest";
import { imageType, sendSchema, unread } from "@/lib/messages";
import { history, updateThread, send } from "@/lib/messages.server";
import type { Caller } from "@/lib/access.server";
import { photoPath, publicPhoto } from "@/lib/media.server";

const id = "edcc4127-9e9f-4b5a-8b8f-8cdcb1c04232";
function member(userId: string) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({ data: { id, user_id: id, status: "open" }, error: null }),
  };
  return { userId, supabase: { from: () => query } } as unknown as Caller;
}
describe("Private inbox", () => {
  it("keeps property files in the validated property namespace", async () => {
    expect(photoPath.safeParse({ propertyId: id, name: id + ".webp" }).success).toBe(true);
    for (const name of ["../" + id + ".png", id + ".svg", id + ".png.html", "/other.jpg"]) {
      expect(photoPath.safeParse({ propertyId: id, name }).success).toBe(false);
      expect((await publicPhoto({ propertyId: id, name })).status).toBe(404);
    }
  });
  it("counts only newer incoming messages", () => {
    const thread = { guest_last_read_at: "2026-12-15T09:30Z", staff_last_read_at: null };
    const messages = [
      { sender_role: "guest", created_at: "2026-12-15T09:30Z" },
      { sender_role: "staff", created_at: "2026-12-15T09:30Z" },
      { sender_role: "staff", created_at: "2026-12-15T10:30Z" },
    ];
    expect(unread(thread, messages, true)).toBe(1);
    expect(unread(thread, messages, false)).toBe(1);
  });
  it("rejects another user's thread even if a broader policy returns it", async () => {
    await expect(history(member("different"), false, id, 10)).rejects.toThrow("Forbidden");
    await expect(
      send(member("different"), { id, staff: false, body: "hello", clientId: id }),
    ).rejects.toThrow("Forbidden");
    await expect(updateThread(member(id), false, id, "assign")).rejects.toThrow("Forbidden");
  });
  it("requires a stable message ID, nonempty text and an actual image signature", () => {
    expect(sendSchema.safeParse({ id, staff: false, body: "   ", clientId: id }).success).toBe(
      false,
    );
    expect(sendSchema.safeParse({ id, staff: false, body: "hello" }).success).toBe(false);
    expect(() => imageType(new TextEncoder().encode("<svg>"))).toThrow();
    expect(imageType(Uint8Array.of(255, 216, 255, 224))).toBe("jpg");
  });
});
