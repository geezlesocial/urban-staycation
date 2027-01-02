import { supabase } from "@/integrations/supabase/client";

export async function fetchAuthorizedPrivateAttachment(attachmentId: string) {
  const { data, error } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (error || !token) throw new Error("Sign in again to access this attachment.");
  const response = await fetch(`/api/private-attachments/${encodeURIComponent(attachmentId)}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) throw new Error("This attachment is unavailable or your access changed.");
  return response.blob();
}

export function savePrivateAttachment(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename
    .replaceAll("\\", "_")
    .replaceAll("/", "_")
    .replaceAll('"', "_")
    .replaceAll("\r", "_")
    .replaceAll("\n", "_");
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
