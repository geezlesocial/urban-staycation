import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import {
  archiveOperationalAttachmentFn,
  listOperationalAttachmentsFn,
  uploadOperationalAttachmentFn,
} from "@/lib/private-attachments.functions";

type ContextKind = "unit_task" | "guest_service_request";

function displayState(state: string) {
  return state.replaceAll("_", " ");
}

async function fetchAuthorizedAttachment(id: string) {
  const { data, error } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (error || !token) throw new Error("Sign in again to access this attachment.");
  const response = await fetch(`/api/private-attachments/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) throw new Error("This attachment is unavailable or your access changed.");
  return response.blob();
}

function saveBlob(blob: Blob, filename: string) {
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

export function OperationalAttachments({
  contextKind,
  contextId,
  allowChanges = true,
}: {
  contextKind: ContextKind;
  contextId: string;
  allowChanges?: boolean;
}) {
  const queryClient = useQueryClient();
  const list = useServerFn(listOperationalAttachmentsFn);
  const upload = useServerFn(uploadOperationalAttachmentFn);
  const archive = useServerFn(archiveOperationalAttachmentFn);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<{ id: string; url: string; filename: string } | null>(
    null,
  );
  const requestKey = useRef(crypto.randomUUID());
  const inputRef = useRef<HTMLInputElement>(null);
  const queryKey = ["private-operational-attachments", contextKind, contextId] as const;

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );

  const attachments = useQuery({
    queryKey,
    queryFn: () => list({ data: { contextKind, contextId } }),
    retry: false,
    staleTime: 15_000,
    refetchInterval: (query) =>
      query.state.data?.ready === true &&
      query.state.data.attachments.some((item) =>
        ["quarantined", "retry_pending", "inspecting"].includes(item.state),
      )
        ? 3_000
        : false,
  });
  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!selectedFile) throw new Error("Choose a file first.");
      const form = new FormData();
      form.set("contextKind", contextKind);
      form.set("contextId", contextId);
      form.set("idempotencyKey", requestKey.current);
      form.set("file", selectedFile);
      return upload({ data: form });
    },
    onSuccess: async () => {
      setSelectedFile(null);
      requestKey.current = crypto.randomUUID();
      if (inputRef.current) inputRef.current.value = "";
      await queryClient.invalidateQueries({ queryKey });
      toast.success("Attachment uploaded to private quarantine for inspection.");
    },
    onError: (error) => toast.error(error.message || "The upload could not be completed."),
  });
  const archiveMutation = useMutation({
    mutationFn: archive,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey });
      toast.success("Attachment archived.");
    },
    onError: () => toast.error("The attachment changed or cannot be archived in this scope."),
  });

  const result = attachments.data;
  const canUpload =
    result?.ready === true && !attachments.isError && !uploadMutation.isPending && !!selectedFile;
  return (
    <section
      aria-label="Private operational attachments"
      className="space-y-2 rounded-lg border border-dashed p-3"
    >
      <div>
        <h4 className="text-sm font-semibold">Private evidence and attachments</h4>
        <p className="text-xs text-muted-foreground">
          Restricted files are scanned in quarantine before an authorized download is available.
        </p>
      </div>
      {attachments.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          Checking attachment accessâ€¦
        </p>
      ) : attachments.isError ? (
        <p role="status" className="text-sm text-muted-foreground">
          Attachment access is unavailable for this record or assignment.
        </p>
      ) : result?.ready !== true ? (
        <p role="status" className="text-sm text-muted-foreground">
          Private operational uploads are unavailable until their managed security gate is accepted.
        </p>
      ) : (
        <>
          {result.attachments.length > 0 ? (
            <ul className="space-y-2" aria-label="Restricted attachment list">
              {result.attachments.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-col gap-2 rounded-md bg-secondary/40 p-2 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="break-all text-sm font-medium">{item.filename}</p>
                    <p className="text-xs text-muted-foreground" role="status">
                      {displayState(item.state)}
                      {item.sizeBytes === null ? "" : ` Â· ${Math.ceil(item.sizeBytes / 1024)} KB`}
                      {item.errorCode ? ` Â· ${displayState(item.errorCode)}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {item.state === "available" && item.mimeType?.startsWith("image/") && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          try {
                            const blob = await fetchAuthorizedAttachment(item.id);
                            setPreview((prior) => {
                              if (prior) URL.revokeObjectURL(prior.url);
                              return {
                                id: item.id,
                                filename: item.filename,
                                url: URL.createObjectURL(blob),
                              };
                            });
                          } catch {
                            toast.error("The image could not be loaded or access changed.");
                          }
                        }}
                      >
                        Preview image
                      </Button>
                    )}
                    {item.state === "available" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          try {
                            saveBlob(await fetchAuthorizedAttachment(item.id), item.filename);
                          } catch {
                            toast.error(
                              "The attachment could not be downloaded or access changed.",
                            );
                          }
                        }}
                      >
                        Download
                      </Button>
                    )}
                    {allowChanges &&
                      [
                        "quarantined",
                        "retry_pending",
                        "available",
                        "rejected",
                        "inspection_failed",
                        "failed",
                      ].includes(item.state) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={archiveMutation.isPending}
                          onClick={() => {
                            if (window.confirm("Archive this attachment from the active record?"))
                              archiveMutation.mutate({
                                data: {
                                  attachmentId: item.id,
                                  expectedVersion: item.version,
                                  reason: "business_request",
                                },
                              });
                          }}
                        >
                          Archive
                        </Button>
                      )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No private attachments for this record.</p>
          )}
          {allowChanges && (
            <form
              className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end"
              onSubmit={(event) => {
                event.preventDefault();
                if (canUpload) uploadMutation.mutate();
              }}
            >
              <label className="grid gap-1 text-sm">
                <span>Select a private image or PDF (up to 15 MB)</span>
                <input
                  ref={inputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  disabled={uploadMutation.isPending}
                  onChange={(event) => {
                    const next = event.currentTarget.files?.[0] ?? null;
                    setSelectedFile(next);
                    requestKey.current = crypto.randomUUID();
                  }}
                  className="min-w-0 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-2"
                />
              </label>
              <Button type="submit" size="sm" disabled={!canUpload}>
                {uploadMutation.isPending ? "Uploadingâ€¦" : "Upload for inspection"}
              </Button>
            </form>
          )}
          {uploadMutation.isPending && (
            <p role="status" className="text-sm text-muted-foreground">
              Upload in progress. Keep this page open; access remains blocked until inspection.
            </p>
          )}
          {preview && (
            <figure className="space-y-2 rounded-md border p-2">
              <img
                src={preview.url}
                alt={`Private evidence preview: ${preview.filename}`}
                className="max-h-80 max-w-full rounded object-contain"
              />
              <figcaption className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>{preview.filename}</span>
                <Button type="button" size="sm" variant="ghost" onClick={() => setPreview(null)}>
                  Close preview
                </Button>
              </figcaption>
            </figure>
          )}
        </>
      )}
      {attachments.isError && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void attachments.refetch()}
        >
          Retry attachment access
        </Button>
      )}
    </section>
  );
}
