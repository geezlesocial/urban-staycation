import { useCallback, useEffect, useState } from "react";
import { FileText, LoaderCircle, RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  getMyVendorApplicationDocuments,
  getVendorReviewQueue,
  requestVendorApplicationInformationFn,
  reviewVendorApplicationFn,
} from "@/lib/vendor-applications.functions";
import type { VendorApplication, VendorDocument } from "@/lib/vendor-applications.server";

type QueueState = Awaited<ReturnType<typeof getVendorReviewQueue>>;
type DocumentState = Record<string, VendorDocument[]>;
const openStatuses = new Set(["under_review", "needs_information"]);

export function VendorReviewQueue() {
  const [state, setState] = useState<QueueState | null>(null);
  const [documents, setDocuments] = useState<DocumentState>({});
  const [requests, setRequests] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setState(await getVendorReviewQueue());
    } catch {
      setMessage("The vendor review queue could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function requestInformation(application: VendorApplication) {
    setBusy(application.id);
    setMessage("");
    try {
      await requestVendorApplicationInformationFn({
        data: {
          applicationId: application.id,
          expectedVersion: application.version,
          request: requests[application.id] ?? "",
        },
      });
      setMessage("Information request recorded.");
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Review action failed.");
    } finally {
      setBusy("");
    }
  }
  async function decide(application: VendorApplication, decision: "approved" | "rejected") {
    setBusy(application.id);
    setMessage("");
    try {
      await reviewVendorApplicationFn({
        data: {
          applicationId: application.id,
          expectedVersion: application.version,
          decision,
          reason: reasons[application.id] ?? "",
        },
      });
      setMessage(
        decision === "approved"
          ? "Application approved and the vendor membership was created. Marketplace activation remains off."
          : "Application decision recorded.",
      );
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Review action failed.");
    } finally {
      setBusy("");
    }
  }
  async function loadDocuments(applicationId: string) {
    try {
      const rows = await getMyVendorApplicationDocuments({ data: { applicationId } });
      setDocuments((previous) => ({ ...previous, [applicationId]: rows }));
    } catch {
      setMessage("Private documents are not available for this application.");
    }
  }
  async function openDocument(document: VendorDocument) {
    const { data, error } = await supabase.storage
      .from("vendor-application-documents")
      .createSignedUrl(document.object_name, 60);
    if (error || !data?.signedUrl) {
      setMessage("The private document is not available to this reviewer.");
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }

  if (loading)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading vendor review queue…
      </p>
    );
  if (!state?.ready)
    return (
      <section className="rounded-2xl border bg-card p-6 shadow-soft">
        <p className="eyebrow">Vendor marketplace</p>
        <h1 className="mt-2 font-display text-3xl">Application review</h1>
        <p className="mt-3 max-w-2xl text-sm text-muted-foreground">
          Review is unavailable until the managed application schema, applicant-only policies,
          private document controls, and MFA-protected database actions pass acceptance. No vendor
          marketplace setting is enabled here.
        </p>
      </section>
    );
  const applications = state.applications.filter((application) =>
    openStatuses.has(application.status),
  );
  return (
    <section className="grid gap-5" aria-labelledby="vendor-review-heading">
      <header>
        <p className="eyebrow">Vendor marketplace</p>
        <h1 id="vendor-review-heading" className="mt-2 font-display text-3xl">
          Application review
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Approval grants only a vendor owner membership. Property, booking, commission, and payout
          features remain disabled.
        </p>
      </header>
      {message && (
        <p role="status" className="rounded-xl border bg-card p-4 text-sm">
          {message}
        </p>
      )}
      <button
        type="button"
        onClick={() => void refresh()}
        className="inline-flex min-h-10 w-fit items-center gap-2 rounded-lg border px-4 text-sm font-semibold"
      >
        <RefreshCw aria-hidden="true" className="h-4 w-4" /> Refresh queue
      </button>
      {applications.length === 0 ? (
        <div className="rounded-2xl border bg-card p-7 text-center">
          <h2 className="font-semibold">No open applications</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            New applicant submissions will appear here.
          </p>
        </div>
      ) : (
        applications.map((application) => (
          <article
            key={application.id}
            className="grid gap-4 rounded-2xl border bg-card p-5 shadow-soft"
          >
            <div className="flex flex-wrap justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">{application.display_name}</h2>
                <p className="text-sm text-muted-foreground">
                  {application.legal_name} · {application.country_code}
                </p>
                <p className="mt-1 text-sm">{application.contact_email}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Submitted {new Date(application.submitted_at).toLocaleString()} · Version{" "}
                  {application.version}
                </p>
              </div>
              <span className="h-fit rounded-full border px-3 py-1 text-xs font-semibold capitalize">
                {application.status.replaceAll("_", " ")}
              </span>
            </div>
            <p className="whitespace-pre-wrap text-sm leading-relaxed">
              {application.business_description}
            </p>
            {application.information_request && (
              <div className="rounded-lg bg-muted/60 p-3 text-sm">
                <p className="font-semibold">Requested information</p>
                <p className="mt-1">{application.information_request}</p>
                {application.applicant_response && (
                  <p className="mt-2">{application.applicant_response}</p>
                )}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void loadDocuments(application.id)}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold"
              >
                <FileText aria-hidden="true" className="h-4 w-4" /> Load private documents
              </button>
              {(documents[application.id] ?? []).map((document) => (
                <button
                  key={document.id}
                  type="button"
                  onClick={() => void openDocument(document)}
                  className="min-h-10 rounded-lg border px-3 text-sm text-primary underline"
                >
                  {document.original_filename}
                </button>
              ))}
            </div>
            {application.status === "under_review" && (
              <div className="grid gap-3 border-t pt-4 lg:grid-cols-2">
                <label className="grid gap-1 text-sm font-medium">
                  Request more information
                  <textarea
                    value={requests[application.id] ?? ""}
                    onChange={(event) =>
                      setRequests((previous) => ({
                        ...previous,
                        [application.id]: event.target.value,
                      }))
                    }
                    minLength={10}
                    maxLength={2000}
                    rows={3}
                    className="rounded-lg border bg-background p-3"
                  />
                </label>
                <div className="grid gap-3">
                  <label className="grid gap-1 text-sm font-medium">
                    Decision reason (required)
                    <textarea
                      value={reasons[application.id] ?? ""}
                      onChange={(event) =>
                        setReasons((previous) => ({
                          ...previous,
                          [application.id]: event.target.value,
                        }))
                      }
                      minLength={10}
                      maxLength={2000}
                      rows={3}
                      className="rounded-lg border bg-background p-3"
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={
                        busy === application.id ||
                        (requests[application.id] ?? "").trim().length < 10
                      }
                      onClick={() => void requestInformation(application)}
                      className="min-h-10 rounded-lg border px-3 text-sm font-semibold disabled:opacity-50"
                    >
                      {busy === application.id && (
                        <LoaderCircle
                          aria-hidden="true"
                          className="mr-2 inline h-4 w-4 animate-spin"
                        />
                      )}
                      Request information
                    </button>
                    <button
                      type="button"
                      disabled={
                        busy === application.id ||
                        (reasons[application.id] ?? "").trim().length < 10
                      }
                      onClick={() => void decide(application, "rejected")}
                      className="min-h-10 rounded-lg border px-3 text-sm font-semibold disabled:opacity-50"
                    >
                      Reject
                    </button>
                    <button
                      type="button"
                      disabled={
                        busy === application.id ||
                        (reasons[application.id] ?? "").trim().length < 10
                      }
                      onClick={() => void decide(application, "approved")}
                      className="min-h-10 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-50"
                    >
                      Approve
                    </button>
                  </div>
                </div>
              </div>
            )}
          </article>
        ))
      )}
    </section>
  );
}
