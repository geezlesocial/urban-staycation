import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { downloadChatAttachment } from "./messages.server";
import {
  privateAttachmentDownload,
  privateAttachmentsEnabled,
  privateOperationalAttachmentsEnabled,
  privateReviewEvidenceEnabled,
  privateVendorDocumentsEnabled,
} from "./private-attachments.server";

function notFound() {
  return new Response("Not found", {
    status: 404,
    headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}

export async function privateConversationAttachmentResponse(
  request: Request,
  params: { conversationId: string; messageId: string; attachmentId: string },
) {
  const authorization = request.headers.get("authorization");
  const token = authorization?.match(/^Bearer ([A-Za-z0-9._~-]+)$/)?.[1];
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!token || !url || !key) return notFound();

  try {
    const supabase = createClient<Database>(url, key, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase.auth.getClaims(token);
    const claims = data?.claims;
    const subject = claims?.sub;
    if (error || !claims || typeof subject !== "string") return notFound();
    return await downloadChatAttachment(
      { supabase, userId: subject, claims: { aal: claims.aal } },
      params.conversationId,
      params.messageId,
      params.attachmentId,
    );
  } catch {
    return notFound();
  }
}

export async function privateAttachmentResponse(request: Request, attachmentId: string) {
  if (
    !privateAttachmentsEnabled() ||
    !(
      privateOperationalAttachmentsEnabled() ||
      privateVendorDocumentsEnabled() ||
      privateReviewEvidenceEnabled()
    )
  )
    return notFound();
  const authorization = request.headers.get("authorization");
  const token = authorization?.match(/^Bearer ([A-Za-z0-9._~-]+)$/)?.[1];
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!token || !url || !key) return notFound();

  try {
    const supabase = createClient<Database>(url, key, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase.auth.getClaims(token);
    const claims = data?.claims;
    const subject = claims?.sub;
    if (error || !claims || typeof subject !== "string") return notFound();
    return await privateAttachmentDownload(
      { supabase, userId: subject, claims: { aal: claims.aal } },
      attachmentId,
    );
  } catch {
    return notFound();
  }
}
