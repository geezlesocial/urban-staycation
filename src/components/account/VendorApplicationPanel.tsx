import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileText, LoaderCircle, UploadCloud } from "lucide-react";
import {
  archiveVendorApplicationDocumentFn,
  getMyVendorApplicationDocuments,
  getMyVendorApplications,
  respondVendorApplicationFn,
  submitVendorApplicationFn,
  uploadVendorApplicationDocumentFn,
  withdrawVendorApplicationFn,
} from "@/lib/vendor-applications.functions";
import {
  fetchAuthorizedPrivateAttachment,
  savePrivateAttachment,
} from "@/lib/private-attachment-client";
import type { VendorApplication, VendorDocument } from "@/lib/vendor-applications.server";

type ApplicationState = Awaited<ReturnType<typeof getMyVendorApplications>>;
const openStatuses = new Set(["under_review", "needs_information"]);

function formatSize(size: number | null) {
  if (size === null) return "Size pending inspection";
  if (size < 1024) return size + " B";
  if (size < 1024 * 1024) return Math.ceil(size / 1024) + " KB";
  return (size / (1024 * 1024)).toFixed(1) + " MB";
}

export function VendorApplicationPanel() {
  const [state, setState] = useState<ApplicationState | null>(null);
  const [documents, setDocuments] = useState<VendorDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [legalName, setLegalName] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [countryCode, setCountryCode] = useState("");
  const [description, setDescription] = useState("");
  const [response, setResponse] = useState("");
  const [documentError, setDocumentError] = useState("");
  const [documentCategory, setDocumentCategory] = useState("business_registration");
  const [documentDescription, setDocumentDescription] = useState("");
  const [preview, setPreview] = useState<{ url: string; filename: string } | null>(null);
  const submissionKey = useRef<string | null>(null);
  const documentKey = useRef<{ fingerprint: string; key: string } | null>(null);
  const current = useMemo(
    () => state?.applications.find((application) => openStatuses.has(application.status)) ?? null,
    [state],
  );
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await getMyVendorApplications();
      setState(next);
      const open = next.applications.find((application) => openStatuses.has(application.status));
      if (open)
        setDocuments(await getMyVendorApplicationDocuments({ data: { applicationId: open.id } }));
      else setDocuments([]);
    } catch {
      setMessage("We could not load vendor application status. Refresh and try again.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      await submitVendorApplicationFn({
        data: {
          submissionKey: (submissionKey.current ??= crypto.randomUUID()),
          legalName,
          displayName,
          countryCode: countryCode.toUpperCase(),
          businessDescription: description,
        },
      });
      setMessage("Your application was submitted for review.");
      submissionKey.current = null;
      setLegalName("");
      setDisplayName("");
      setCountryCode("");
      setDescription("");
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "We could not submit this application.");
    } finally {
      setBusy(false);
    }
  }
  async function withdraw(application: VendorApplication) {
    setBusy(true);
    setMessage("");
    try {
      await withdrawVendorApplicationFn({
        data: { applicationId: application.id, expectedVersion: application.version },
      });
      setMessage("Your application was withdrawn.");
      await refresh();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "We could not withdraw this application.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function respond(application: VendorApplication) {
    setBusy(true);
    setMessage("");
    try {
      await respondVendorApplicationFn({
        data: {
          applicationId: application.id,
          expectedVersion: application.version,
          response,
        },
      });
      setResponse("");
      setMessage("Your information was sent to the review team.");
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "We could not send your response.");
    } finally {
      setBusy(false);
    }
  }
  async function upload(application: VendorApplication, file: File) {
    setBusy(true);
    setDocumentError("");
    try {
      if (file.size < 1 || file.size > 10 * 1024 * 1024)
        throw new Error("Choose a document no larger than 10 MB.");
      if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type))
        throw new Error("Choose a PDF, JPEG, PNG, or WebP document.");
      if (documentDescription.trim().length < 5)
        throw new Error("Add a short description for the review team.");
      const digest = new Uint8Array(
        await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
      );
      const fileDigest = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
      const fingerprint = [
        application.id,
        file.name,
        file.type,
        String(file.size),
        String(file.lastModified),
        fileDigest,
        documentCategory,
        documentDescription.trim(),
      ].join(":");
      const priorKey = documentKey.current;
      const idempotencyKey =
        priorKey?.fingerprint === fingerprint ? priorKey.key : crypto.randomUUID();
      documentKey.current = { fingerprint, key: idempotencyKey };
      const form = new FormData();
      form.set("applicationId", application.id);
      form.set("idempotencyKey", idempotencyKey);
      form.set("file", file);
      form.set("category", documentCategory);
      form.set("description", documentDescription.trim());
      await uploadVendorApplicationDocumentFn({ data: form });
      documentKey.current = null;
      setDocumentDescription("");
      setDocuments(
        await getMyVendorApplicationDocuments({ data: { applicationId: application.id } }),
      );
    } catch (error) {
      setDocumentError(error instanceof Error ? error.message : "Private document upload failed.");
    } finally {
      setBusy(false);
    }
  }
  async function openDocument(document: VendorDocument) {
    setDocumentError("");
    try {
      const blob = await fetchAuthorizedPrivateAttachment(document.id);
      if (blob.type.startsWith("image/")) {
        setPreview((previous) => {
          if (previous) URL.revokeObjectURL(previous.url);
          return { url: URL.createObjectURL(blob), filename: document.original_filename };
        });
      } else {
        savePrivateAttachment(blob, document.original_filename);
      }
    } catch {
      setDocumentError("This private document is not available to your account.");
    }
  }
  async function archiveDocument(document: VendorDocument) {
    try {
      await archiveVendorApplicationDocumentFn({
        data: { attachmentId: document.id, expectedVersion: document.version },
      });
      setDocuments(
        await getMyVendorApplicationDocuments({ data: { applicationId: document.application_id } }),
      );
    } catch (error) {
      setDocumentError(
        error instanceof Error ? error.message : "The document could not be archived.",
      );
    }
  }

  if (loading)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading vendor application…
      </p>
    );
  if (!state?.ready)
    return (
      <section
        className="rounded-2xl border bg-card p-6 shadow-soft"
        aria-labelledby="vendor-gated-title"
      >
        <h2 id="vendor-gated-title" className="font-display text-2xl">
          Vendor applications are not open yet
        </h2>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          The application and document workflow will open after its managed database security review
          is accepted. Your customer account and bookings are unchanged.
        </p>
      </section>
    );

  return (
    <section className="grid gap-6" aria-labelledby="vendor-application-heading">
      <div>
        <p className="eyebrow">Vendor onboarding</p>
        <h1 id="vendor-application-heading" className="mt-2 font-display text-3xl">
          Vendor application
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Applying does not grant a vendor role or activate the marketplace. The review team checks
          each application.
        </p>
      </div>
      {message && (
        <p role="status" className="rounded-xl border bg-card p-4 text-sm">
          {message}
        </p>
      )}
      {current ? (
        <article className="rounded-2xl border bg-card p-5 shadow-soft">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold">{current.display_name}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Status: {current.status.replaceAll("_", " ")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Application version {current.version}
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void withdraw(current)}
              className="min-h-10 rounded-lg border px-4 text-sm font-semibold disabled:opacity-50"
            >
              Withdraw application
            </button>
          </div>
          {current.information_request && (
            <div className="mt-5 grid gap-3 rounded-xl bg-muted/50 p-4">
              <h3 className="font-semibold">Information requested</h3>
              <p className="text-sm">{current.information_request}</p>
              <label className="grid gap-1 text-sm font-medium">
                Your response
                <textarea
                  value={response}
                  onChange={(event) => setResponse(event.target.value)}
                  rows={4}
                  maxLength={4000}
                  className="rounded-lg border bg-background p-3"
                />
              </label>
              <button
                type="button"
                disabled={busy || response.trim().length < 5}
                onClick={() => void respond(current)}
                className="min-h-10 w-fit rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"
              >
                Send response
              </button>
            </div>
          )}
          {openStatuses.has(current.status) && (
            <div className="mt-5 grid gap-3">
              <h3 className="font-semibold">Private supporting documents</h3>
              {state.documentsReady ? (
                <>
                  <p className="text-sm text-muted-foreground">
                    PDF, JPEG, PNG, or WebP; up to 10 MB. Files stay private and quarantined until
                    inspection succeeds. Only you and AAL2-verified application reviewers can access
                    them.
                  </p>
                  <label className="grid max-w-xl gap-1 text-sm font-medium">
                    Document category
                    <select
                      value={documentCategory}
                      disabled={busy}
                      onChange={(event) => setDocumentCategory(event.target.value)}
                      className="min-h-11 rounded-lg border bg-background px-3"
                    >
                      <option value="business_registration">Business registration</option>
                      <option value="tax_document">Tax document</option>
                      <option value="insurance">Insurance</option>
                      <option value="property_authorization">Property authorization</option>
                      <option value="other">Other</option>
                    </select>
                  </label>
                  <label className="grid max-w-xl gap-1 text-sm font-medium">
                    Description for the review team
                    <textarea
                      value={documentDescription}
                      onChange={(event) => setDocumentDescription(event.target.value)}
                      maxLength={500}
                      minLength={5}
                      rows={3}
                      disabled={busy}
                      className="rounded-lg border bg-background p-3"
                    />
                  </label>
                  <label className="flex w-fit min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-4 text-sm font-semibold focus-within:outline focus-within:outline-2 focus-within:outline-primary">
                    <UploadCloud aria-hidden="true" className="h-4 w-4" />
                    Add or replace a document
                    <input
                      type="file"
                      accept=".pdf,image/jpeg,image/png,image/webp"
                      capture="environment"
                      className="sr-only"
                      disabled={busy || documentDescription.trim().length < 5}
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        if (file) void upload(current, file);
                        event.currentTarget.value = "";
                      }}
                    />
                  </label>
                  {busy && (
                    <p role="status" className="text-sm text-muted-foreground">
                      Uploading, verifying stored bytes, and placing the document in quarantine…
                    </p>
                  )}
                  <ul className="grid gap-2" aria-label="Private application documents">
                    {documents.map((document) => (
                      <li
                        key={document.id}
                        className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="break-all text-sm font-medium">
                            <FileText aria-hidden="true" className="mr-2 inline h-4 w-4" />
                            {document.original_filename}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {document.category?.replaceAll("_", " ")} ·{" "}
                            {document.lifecycle_state.replaceAll("_", " ")} ·{" "}
                            {formatSize(document.size_bytes)}
                          </p>
                          {document.description && (
                            <p className="mt-1 text-sm">{document.description}</p>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {document.lifecycle_state === "available" && (
                            <button
                              type="button"
                              onClick={() => void openDocument(document)}
                              className="min-h-10 rounded-lg border px-3 text-sm font-semibold"
                            >
                              {document.mime_type?.startsWith("image/") ? "Preview" : "Download"}
                            </button>
                          )}
                          {!["archived", "retention_restricted", "uploading"].includes(
                            document.lifecycle_state,
                          ) && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void archiveDocument(document)}
                              className="min-h-10 rounded-lg border px-3 text-sm"
                            >
                              Archive
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                  {preview && (
                    <figure className="space-y-2 rounded-lg border p-3">
                      <img
                        src={preview.url}
                        alt={`Private application document preview: ${preview.filename}`}
                        className="max-h-80 max-w-full rounded object-contain"
                      />
                      <figcaption className="flex items-center justify-between gap-3 text-sm">
                        <span className="break-all">{preview.filename}</span>
                        <button
                          type="button"
                          onClick={() => setPreview(null)}
                          className="min-h-10 rounded-lg border px-3"
                        >
                          Close preview
                        </button>
                      </figcaption>
                    </figure>
                  )}
                </>
              ) : (
                <p role="status" className="rounded-lg border bg-muted/40 p-3 text-sm">
                  Private document management remains closed until its managed schema, scanner,
                  credential and authorization acceptance gates are approved.
                </p>
              )}
              {documentError && (
                <p role="alert" className="text-sm text-destructive">
                  {documentError}
                </p>
              )}
            </div>
          )}
        </article>
      ) : (
        <form
          onSubmit={(event) => void submit(event)}
          className="grid gap-4 rounded-2xl border bg-card p-5 shadow-soft sm:grid-cols-2"
        >
          <label className="grid gap-1 text-sm font-medium">
            Registered business name
            <input
              required
              minLength={2}
              maxLength={160}
              value={legalName}
              onChange={(event) => setLegalName(event.target.value)}
              className="min-h-11 rounded-lg border bg-background px-3"
            />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Public business name
            <input
              required
              minLength={2}
              maxLength={120}
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              className="min-h-11 rounded-lg border bg-background px-3"
            />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Country code
            <input
              required
              minLength={2}
              maxLength={2}
              pattern="[A-Za-z]{2}"
              autoComplete="country"
              value={countryCode}
              onChange={(event) => setCountryCode(event.target.value.toUpperCase())}
              className="min-h-11 rounded-lg border bg-background px-3"
            />
          </label>
          <label className="grid gap-1 text-sm font-medium sm:col-span-2">
            Business and accommodation overview
            <textarea
              required
              minLength={20}
              maxLength={4000}
              rows={5}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              className="rounded-lg border bg-background p-3"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex min-h-11 w-fit items-center gap-2 rounded-lg bg-primary px-4 font-semibold text-primary-foreground disabled:opacity-50"
          >
            {busy && <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />}
            Submit for review
          </button>
        </form>
      )}
      {state.applications
        .filter((item) => !openStatuses.has(item.status))
        .map((application) => (
          <article key={application.id} className="rounded-xl border bg-card p-4">
            <p className="font-semibold">{application.display_name}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Status: {application.status.replaceAll("_", " ")}
            </p>
          </article>
        ))}
    </section>
  );
}
