import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  fetchAuthorizedPrivateAttachment,
  savePrivateAttachment,
} from "@/lib/private-attachment-client";
import {
  archiveReviewEvidenceFn,
  listReviewEvidenceFn,
  uploadReviewEvidenceFn,
} from "@/lib/review-evidence.functions";
import { listPrivateReviewModerationEventsFn } from "@/lib/review-moderation.functions";

const evidenceCategories = ["check_in", "cleanliness", "damage", "safety", "other"] as const;

function label(value: string) {
  return value.replaceAll("_", " ");
}

export function ReviewEvidencePanel({
  reviewId,
  mode,
  status,
}: {
  reviewId: string;
  mode: "owner" | "moderator";
  status: string;
}) {
  const client = useQueryClient();
  const list = useServerFn(listReviewEvidenceFn);
  const upload = useServerFn(uploadReviewEvidenceFn);
  const archive = useServerFn(archiveReviewEvidenceFn);
  const audit = useServerFn(listPrivateReviewModerationEventsFn);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [category, setCategory] = useState<(typeof evidenceCategories)[number]>("other");
  const [description, setDescription] = useState("");
  const [preview, setPreview] = useState<{ url: string; filename: string } | null>(null);
  const requestKey = useRef(crypto.randomUUID());
  const input = useRef<HTMLInputElement>(null);
  const queryKey = ["private-review-evidence", reviewId] as const;
  const evidence = useQuery({
    queryKey,
    queryFn: () => list({ data: { reviewId } }),
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.ready === true &&
      query.state.data.attachments.some((item) =>
        ["quarantined", "retry_pending", "inspecting"].includes(item.state),
      )
        ? 3000
        : false,
  });
  const history = useQuery({
    queryKey: ["private-review-moderation-history", reviewId],
    queryFn: () => audit({ data: { reviewId } }),
    enabled: mode === "moderator",
    retry: false,
  });
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!selectedFile || selectedFile.size < 1 || selectedFile.size > 10 * 1024 * 1024)
        throw new Error("Choose an image or PDF no larger than 10 MB.");
      if (description.trim().length < 5 || description.trim().length > 500)
        throw new Error("Describe the evidence in 5 to 500 characters.");
      const form = new FormData();
      form.set("reviewId", reviewId);
      form.set("idempotencyKey", requestKey.current);
      form.set("category", category);
      form.set("description", description.trim());
      form.set("file", selectedFile);
      return upload({ data: form });
    },
    onSuccess: async () => {
      setSelectedFile(null);
      setDescription("");
      requestKey.current = crypto.randomUUID();
      if (input.current) input.current.value = "";
      await client.invalidateQueries({ queryKey });
      toast.success("Evidence uploaded to private quarantine for malware inspection.");
    },
    onError: (error) => toast.error(error.message || "Evidence upload was not accepted."),
  });
  const archiveMutation = useMutation({
    mutationFn: archive,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey });
      await client.invalidateQueries({ queryKey: ["private-review-moderation-history", reviewId] });
      toast.success("Evidence archived. Its audit and catalog record are retained.");
    },
    onError: (error) => toast.error(error.message || "Evidence could not be archived."),
  });

  const result = evidence.data;
  return (
    <section
      aria-label={
        mode === "owner" ? "Private review evidence" : "Private review evidence moderation"
      }
      className="mt-3 grid gap-3 rounded-xl border border-dashed p-3"
    >
      <div>
        <h3 className="font-semibold">Private review evidence</h3>
        <p className="text-xs text-muted-foreground">
          Evidence is never published with the review. Only its booking owner and an authorized
          property or global moderator can access inspected files.
        </p>
      </div>
      {evidence.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          Checking evidence access…
        </p>
      ) : evidence.isError ? (
        <p role="status" className="text-sm text-muted-foreground">
          Evidence is unavailable for this review or your authorization changed.
        </p>
      ) : result?.ready !== true ? (
        <p role="status" className="text-sm text-muted-foreground">
          Private review evidence remains disabled until its managed security and scanner gates
          pass.
        </p>
      ) : (
        <>
          {result.attachments.length ? (
            <ul className="grid gap-2" aria-label="Private review evidence files">
              {result.attachments.map((item) => (
                <li
                  key={item.id}
                  className="grid gap-2 rounded-lg bg-secondary/40 p-3 sm:flex sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="break-all text-sm font-medium">{item.filename}</p>
                    <p className="text-xs capitalize text-muted-foreground" role="status">
                      {label(item.state)}
                      {item.sizeBytes === null ? "" : ` · ${Math.ceil(item.sizeBytes / 1024)} KB`}
                      {item.errorCode ? ` · ${label(item.errorCode)}` : ""}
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
                            const blob = await fetchAuthorizedPrivateAttachment(item.id);
                            setPreview((previous) => {
                              if (previous) URL.revokeObjectURL(previous.url);
                              return { url: URL.createObjectURL(blob), filename: item.filename };
                            });
                          } catch {
                            toast.error(
                              "The private image could not be previewed or access changed.",
                            );
                          }
                        }}
                      >
                        Preview
                      </Button>
                    )}
                    {item.state === "available" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          try {
                            savePrivateAttachment(
                              await fetchAuthorizedPrivateAttachment(item.id),
                              item.filename,
                            );
                          } catch {
                            toast.error(
                              "The private evidence could not be downloaded or access changed.",
                            );
                          }
                        }}
                      >
                        Download
                      </Button>
                    )}
                    {(mode === "moderator" || (mode === "owner" && status === "pending")) &&
                      ["quarantined", "available", "rejected", "failed"].includes(item.state) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={archiveMutation.isPending}
                          onClick={() =>
                            archiveMutation.mutate({
                              data: {
                                attachmentId: item.id,
                                expectedVersion: item.version,
                                reason: mode === "owner" ? "customer_request" : "business_request",
                              },
                            })
                          }
                        >
                          Archive{mode === "owner" ? " / replace" : ""}
                        </Button>
                      )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No private evidence has been submitted.</p>
          )}
          {preview && (
            <figure className="grid gap-2 rounded-lg border p-3">
              <img
                src={preview.url}
                alt={`Private review evidence preview: ${preview.filename}`}
                className="max-h-80 w-full rounded object-contain"
              />
              <figcaption className="text-xs text-muted-foreground">
                Private, inspected evidence · {preview.filename}
              </figcaption>
            </figure>
          )}
          {mode === "owner" && status === "pending" && (
            <form
              className="grid gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (selectedFile) uploadMutation.mutate();
              }}
            >
              <label className="grid gap-1 text-sm">
                Evidence category
                <select
                  value={category}
                  onChange={(event) =>
                    setCategory(event.currentTarget.value as (typeof evidenceCategories)[number])
                  }
                  className="min-h-10 rounded-lg border bg-background px-3"
                >
                  {evidenceCategories.map((value) => (
                    <option key={value} value={value}>
                      {label(value)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-sm">
                Evidence description
                <textarea
                  value={description}
                  onChange={(event) => setDescription(event.currentTarget.value)}
                  minLength={5}
                  maxLength={500}
                  required
                  className="min-h-20 rounded-lg border bg-background p-3"
                />
              </label>
              <label className="grid gap-1 text-sm">
                Select a private image or PDF (up to 10 MB)
                <input
                  ref={input}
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
              <Button type="submit" disabled={!selectedFile || uploadMutation.isPending}>
                {uploadMutation.isPending ? "Uploading to quarantine…" : "Upload private evidence"}
              </Button>
            </form>
          )}
        </>
      )}
      {mode === "moderator" && (
        <div
          className="grid gap-1 border-t pt-3 text-xs text-muted-foreground"
          aria-label="Review moderation audit history"
        >
          <strong className="text-foreground">Moderation history</strong>
          {history.isError ? (
            <p>Audit history is unavailable.</p>
          ) : history.isPending ? (
            <p role="status">Loading audit history…</p>
          ) : history.data?.events.length ? (
            history.data.events.map((event) => (
              <p key={event.id}>
                {event.from_status} → {event.to_status}
                {event.reason_code ? ` · ${label(event.reason_code)}` : ""} ·{" "}
                {new Date(event.created_at).toLocaleString()}
              </p>
            ))
          ) : (
            <p>No moderation decisions recorded.</p>
          )}
        </div>
      )}
    </section>
  );
}
