import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  archiveOperationalPrivateAttachment,
  listOperationalPrivateAttachments,
  uploadOperationalPrivateAttachment,
} from "./private-attachments.server";

const operationalContext = z.enum(["unit_task", "guest_service_request"]);
const listInput = z.object({ contextKind: operationalContext, contextId: z.uuid() });

export const listOperationalAttachmentsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(listInput)
  .handler(({ context, data }) =>
    listOperationalPrivateAttachments(context, data.contextKind, data.contextId),
  );

export const uploadOperationalAttachmentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((value: FormData) => z.instanceof(FormData).parse(value))
  .handler(({ context, data }) =>
    uploadOperationalPrivateAttachment(context, {
      contextKind: operationalContext.parse(data.get("contextKind")),
      contextId: z.uuid().parse(data.get("contextId")),
      file: z.instanceof(File).parse(data.get("file")),
      idempotencyKey: z.uuid().parse(data.get("idempotencyKey")),
    }),
  );

export const archiveOperationalAttachmentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      attachmentId: z.uuid(),
      expectedVersion: z.number().int().positive(),
      reason: z.enum(["customer_request", "business_request"]),
    }),
  )
  .handler(({ context, data }) => archiveOperationalPrivateAttachment(context, data));
