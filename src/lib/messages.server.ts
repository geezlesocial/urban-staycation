import { checked, requireStaff, type Caller } from "./access.server";
import { unread, attachmentName, imageType, type Send } from "./messages";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

async function member(caller: Caller, staff: boolean, id: string) {
  if (staff) await requireStaff(caller, "messages");
  const thread = checked(
    await caller.supabase
      .from("conversations")
      .select("id,user_id,status,last_message_at")
      .eq("id", id)
      .single(),
  );
  if (!staff && thread.user_id !== caller.userId) throw new Error("Forbidden");
  return thread;
}

export async function inbox(caller: Caller, staff: boolean) {
  if (staff) await requireStaff(caller, "messages");
  let query = caller.supabase
    .from("conversations")
    .select(
      "id,subject,status,assigned_to,last_message_at,guest_last_read_at,staff_last_read_at,messages(sender_role,created_at)",
    )
    .order("last_message_at", { ascending: false })
    .order("created_at", { referencedTable: "messages", ascending: false })
    .limit(100, { referencedTable: "messages" })
    .limit(100);
  if (!staff) query = query.eq("user_id", caller.userId);
  return checked(await query).map(({ messages, ...thread }) => ({
    ...thread,
    unread: unread(thread, messages, staff),
  }));
}

export async function history(caller: Caller, staff: boolean, id: string, limit: number) {
  await member(caller, staff, id);
  const rows = checked(
    await caller.supabase
      .from("messages")
      .select("id,body,sender_role,created_at")
      .eq("conversation_id", id)
      .order("created_at", { ascending: false })
      .order("id")
      .limit(limit),
  );
  return rows.reverse();
}

export async function send(caller: Caller, input: Send, upload = false) {
  const { id, staff, start, body, clientId } = input;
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
  action: "read" | "assign" | "resolve" | "reopen",
  last?: string,
) {
  await member(caller, staff, id);
  const db = caller.supabase;
  if (action === "read" && last) {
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
    const { error } = await db
      .from("conversations")
      .update(receipt)
      .eq("id", id)
      .or(`${column}.is.null,${column}.lt.${message.created_at}`);
    if (error) throw new Error("Could not mark messages read.");
  } else {
    if (!staff || action === "read") throw new Error("Forbidden");
    const fields =
      action === "assign"
        ? { assigned_to: caller.userId }
        : { status: action === "resolve" ? "resolved" : "open" };
    checked(await db.from("conversations").update(fields).eq("id", id).select("id").single());
  }
  return true;
}

export async function storeImage(
  bucket: "chat-attachments" | "property-images",
  prefix: string,
  file: File,
) {
  if (!(file instanceof File) || !file.size || file.size > 5 * 1024 * 1024)
    throw new Error("Choose an image up to 5 MB.");
  const ext = imageType(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  const name = `${crypto.randomUUID()}.${ext}`;
  const storage = supabaseAdmin.storage.from(bucket);
  const { error } = await storage.upload(`${prefix}/${name}`, file, {
    contentType: `image/${ext === "jpg" ? "jpeg" : ext}`,
    upsert: false,
  });
  if (error) throw new Error("Image storage is unavailable. Try again later.");
  return name;
}
export async function uploadChat(caller: Caller, id: string, staff: boolean, file: File) {
  await member(caller, staff, id);
  const name = await storeImage("chat-attachments", `${id}/${caller.userId}`, file);
  return send(
    caller,
    { id, staff, clientId: crypto.randomUUID(), body: `attachment:${name}` },
    true,
  );
}
export async function getAttachment(caller: Caller, id: string, staff: boolean, messageId: string) {
  await member(caller, staff, id);
  const message = checked(
    await caller.supabase
      .from("messages")
      .select("sender_id,body")
      .eq("conversation_id", id)
      .eq("id", messageId)
      .single(),
  );
  const name = attachmentName.exec(message.body)?.[1];
  if (!name) throw new Error("Not an attachment");
  const file = await supabaseAdmin.storage
    .from("chat-attachments")
    .createSignedUrl(`${id}/${message.sender_id}/${name}`, 60, { download: true });
  if (file.error) throw new Error("Attachment unavailable");
  return file.data.signedUrl;
}
