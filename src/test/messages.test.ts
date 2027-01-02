import { describe, expect, it, vi } from "vitest";
import {
  imageType,
  sendSchema,
  unread,
  canHandle,
  historySchema,
  bookingSupportNotice,
  bookingSupportQuickReplies,
} from "@/lib/messages";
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
  it("offers booking-linked change, cancellation and refund requests without claiming execution", () => {
    expect(bookingSupportQuickReplies).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/change to my dates, unit or guests/i),
        expect.stringMatching(/request cancellation/i),
        expect.stringMatching(/eligible for a full or partial refund/i),
      ]),
    );
    expect(bookingSupportNotice).toMatch(/booking stays unchanged/i);
    expect(bookingSupportNotice).toMatch(/no refund is issued/i);
  });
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
  it("preserves microseconds on long threads and rejects malformed cursors", () => {
    const messages = Array.from({ length: 130 }, () => ({
      sender_role: "staff",
      created_at: "2026-12-15T09:30:00.123002Z",
    }));
    expect(
      unread(
        { guest_last_read_at: "2026-12-15T09:30:00.123001Z", staff_last_read_at: null },
        messages,
        false,
      ),
    ).toBe(130);
    expect(
      historySchema.safeParse({ staff: false, id, cursor: { at: messages[0]!.created_at, id } })
        .success,
    ).toBe(true);
    expect(
      historySchema.safeParse({ staff: false, id, cursor: { at: "today,created_at.is.null", id } })
        .success,
    ).toBe(false);
  });
  it("restricts handling assigned work to managers and the assignee", () => {
    expect(canHandle(null, id, "support")).toBe(false);
    expect(canHandle(null, id, "staff")).toBe(false);
    expect(canHandle(null, id, "admin")).toBe(true);
    expect(canHandle(id, id, "support")).toBe(true);
    expect(canHandle(id, "other", "staff")).toBe(false);
    expect(canHandle(id, "other", "admin")).toBe(true);
  });
  it("rejects another user's thread even if a broader policy returns it", async () => {
    await expect(history(member("different"), false, id, 10)).rejects.toThrow("Forbidden");
    await expect(
      send(member("different"), { id, staff: false, body: "hello", clientId: id }),
    ).rejects.toThrow("Forbidden");
    await expect(updateThread(member(id), false, id, "assign")).rejects.toThrow("Forbidden");
  });
  it("uses the managed receipt RPC after the access contract is enabled", async () => {
    const previous = process.env["MANAGED_CONVERSATION_RPC_READY"];
    process.env["MANAGED_CONVERSATION_RPC_READY"] = "true";
    const rpc = vi.fn().mockResolvedValue({ error: null });
    const update = vi.fn();
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id, user_id: id, status: "open" }, error: null }),
      update,
    };
    const caller = {
      userId: id,
      supabase: { from: vi.fn().mockReturnValue(query), rpc },
    } as unknown as Caller;
    try {
      await expect(updateThread(caller, false, id, "read", id)).resolves.toBe(true);
      expect(rpc).toHaveBeenCalledWith("mark_conversation_read", { p_thread: id, p_message: id });
      expect(update).not.toHaveBeenCalled();
      rpc.mockResolvedValueOnce({ error: { code: "42501" } });
      await expect(updateThread(caller, false, id, "read", id)).rejects.toThrow(
        "Could not mark messages read",
      );
    } finally {
      if (previous === undefined) delete process.env["MANAGED_CONVERSATION_RPC_READY"];
      else process.env["MANAGED_CONVERSATION_RPC_READY"] = previous;
    }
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
