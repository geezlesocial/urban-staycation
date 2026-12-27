import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileText, LoaderCircle, UploadCloud } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  getMyVendorApplicationDocuments,
  getMyVendorApplications,
  registerVendorApplicationDocumentFn,
  respondVendorApplicationFn,
  submitVendorApplicationFn,
  withdrawVendorApplicationFn,
} from "@/lib/vendor-applications.functions";
import type { VendorApplication, VendorDocument } from "@/lib/vendor-applications.server";

type ApplicationState = Awaited<ReturnType<typeof getMyVendorApplications>>;
const openStatuses = new Set(["under_review", "needs_information"]);

async function checksum(file: File) {
  const bytes = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function formatSize(size: number) {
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
  const submissionKey = useRef<string | null>(null);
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
      if (file.size < 1 || file.size > 20 * 1024 * 1024)
        throw new Error("Choose a document no larger than 20 MB.");
      if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type))
        throw new Error("Choose a PDF, JPEG, PNG, or WebP document.");
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-140) || "document";
      const objectName = application.id + "/" + crypto.randomUUID() + "/" + safeName;
      const { error: uploadError } = await supabase.storage
        .from("vendor-application-documents")
        .upload(objectName, file, { contentType: file.type, upsert: false });
      if (uploadError) throw new Error("The private document upload was denied or failed.");
      try {
        await registerVendorApplicationDocumentFn({
          data: {
            applicationId: application.id,
            objectName,
            originalFilename: file.name.slice(0, 180),
            mimeType: file.type as "application/pdf" | "image/jpeg" | "image/png" | "image/webp",
            sizeBytes: file.size,
            sha256Hex: await checksum(file),
          },
        });
      } catch (error) {
        await supabase.storage.from("vendor-application-documents").remove([objectName]);
        throw error;
      }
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
    const { data, error } = await supabase.storage
      .from("vendor-application-documents")
      .createSignedUrl(document.object_name, 60);
    if (error || !data?.signedUrl) {
      setDocumentError("This private document is not available to your account.");
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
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
              <p className="text-sm text-muted-foreground">
                PDF, JPEG, PNG, or WebP; up to 20 MB. Only you and verified reviewers can access
                these files.
              </p>
              <label className="flex w-fit min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-4 text-sm font-semibold focus-within:outline focus-within:outline-2 focus-within:outline-primary">
                <UploadCloud aria-hidden="true" className="h-4 w-4" />
                Add a document
                <input
                  type="file"
                  accept=".pdf,image/jpeg,image/png,image/webp"
                  className="sr-only"
                  disabled={busy}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    if (file) void upload(current, file);
                    event.currentTarget.value = "";
                  }}
                />
              </label>
              {documents.map((document) => (
                <button
                  key={document.id}
                  type="button"
                  onClick={() => void openDocument(document)}
                  className="flex min-h-10 items-center gap-2 text-left text-sm text-primary underline"
                >
                  <FileText aria-hidden="true" className="h-4 w-4" />
                  {document.original_filename}{" "}
                  <span className="text-muted-foreground">({formatSize(document.size_bytes)})</span>
                </button>
              ))}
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
