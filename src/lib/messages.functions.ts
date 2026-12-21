import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { threadSchema, sendSchema, historySchema, pageSize } from "./messages";
import { inbox, history, send, updateThread, uploadChat, getAttachment } from "./messages.server";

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
