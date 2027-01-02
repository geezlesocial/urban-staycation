import type { Caller } from "./access.server";
import { staffRole } from "./access.server";
import { currentPolicy } from "./policy.server";
import {
  privateVendorDocumentsEnabled,
  uploadPrivateVendorDocument,
} from "./private-attachments.server";

export type VendorApplication = {
  id: string;
  applicant_user_id: string;
  legal_name: string;
  display_name: string;
  contact_email: string;
  country_code: string;
  business_description: string;
  status: "under_review" | "needs_information" | "approved" | "rejected" | "withdrawn";
  version: number;
  information_request: string | null;
  applicant_response: string | null;
  submitted_at: string;
  updated_at: string;
  reviewed_at: string | null;
  decision_reason: string | null;
};
export type VendorDocument = {
  id: string;
  application_id: string;
  original_filename: string;
  mime_type: string | null;
  size_bytes: number | null;
  lifecycle_state: string;
  version: number;
  category: string | null;
  description: string | null;
  created_at: string;
};
type VendorError = { code?: string; message?: string } | null;
type VendorResult = { data: unknown; error: VendorError };
type VendorQuery = PromiseLike<VendorResult> & {
  eq(column: string, value: string): VendorQuery;
  order(column: string, options: { ascending: boolean }): VendorQuery;
};
type VendorClient = {
  from(table: string): { select(columns: string): VendorQuery };
  rpc(name: string, args: Record<string, unknown>): Promise<VendorResult>;
};

function ready() {
  return currentPolicy().secure && process.env["MANAGED_VENDOR_APPLICATION_RPC_READY"] === "true";
}
function client(caller: Caller) {
  return caller.supabase as unknown as VendorClient;
}
function checkResult(result: VendorResult) {
  if (result.error) {
    if (result.error.code === "23505")
      throw new Error("An application is already open. Refresh your account.");
    if (result.error.code === "P0001" || result.error.code === "40001")
      throw new Error("That application changed or is no longer available. Refresh and try again.");
    throw new Error("Vendor applications are temporarily unavailable.");
  }
  return result.data;
}
async function manager(caller: Caller) {
  if (!ready()) return false;
  const role = await staffRole(caller);
  if (role !== "owner" && role !== "admin") throw new Error("Forbidden");
  return true;
}
export async function listMyVendorApplications(caller: Caller) {
  if (!ready())
    return {
      ready: false as const,
      documentsReady: false as const,
      applications: [] as VendorApplication[],
    };
  const result = await client(caller)
    .from("vendor_applications")
    .select(
      "id,applicant_user_id,legal_name,display_name,contact_email,country_code,business_description,status,version,information_request,applicant_response,submitted_at,updated_at,reviewed_at,decision_reason",
    )
    .eq("applicant_user_id", caller.userId)
    .order("submitted_at", { ascending: false });
  if (result.error) throw new Error("Vendor applications are temporarily unavailable.");
  return {
    ready: true as const,
    documentsReady: privateVendorDocumentsEnabled(),
    applications: (result.data ?? []) as VendorApplication[],
  };
}
export async function listVendorApplicationDocuments(caller: Caller, applicationId: string) {
  if (!ready() || !privateVendorDocumentsEnabled()) return [] as VendorDocument[];
  const result = await client(caller).rpc("list_private_attachments", {
    p_context_kind: "vendor_application",
    p_context_id: applicationId,
  });
  if (result.error) throw new Error("Private application documents are temporarily unavailable.");
  if (!Array.isArray(result.data)) throw new Error("Private document metadata is invalid.");
  return result.data.map((value) => {
    if (!value || typeof value !== "object")
      throw new Error("Private document metadata is invalid.");
    const row = value as Record<string, unknown>;
    if (
      typeof row["id"] !== "string" ||
      row["context_kind"] !== "vendor_application" ||
      row["context_id"] !== applicationId ||
      typeof row["original_filename"] !== "string" ||
      typeof row["lifecycle_state"] !== "string" ||
      typeof row["version"] !== "number" ||
      typeof row["created_at"] !== "string"
    )
      throw new Error("Private document metadata is invalid.");
    const size = row["actual_size_bytes"];
    return {
      id: row["id"],
      application_id: applicationId,
      original_filename: row["original_filename"],
      mime_type: typeof row["actual_mime_type"] === "string" ? row["actual_mime_type"] : null,
      size_bytes:
        typeof size === "number" || (typeof size === "string" && /^\d+$/u.test(size))
          ? Number(size)
          : null,
      lifecycle_state: row["lifecycle_state"],
      version: row["version"],
      category: typeof row["document_category"] === "string" ? row["document_category"] : null,
      description:
        typeof row["document_description"] === "string" ? row["document_description"] : null,
      created_at: row["created_at"],
    };
  });
}
export async function listVendorReviewQueue(caller: Caller) {
  if (!(await manager(caller)))
    return {
      ready: false as const,
      documentsReady: false as const,
      applications: [] as VendorApplication[],
    };
  const result = await client(caller)
    .from("vendor_applications")
    .select(
      "id,applicant_user_id,legal_name,display_name,contact_email,country_code,business_description,status,version,information_request,applicant_response,submitted_at,updated_at,reviewed_at,decision_reason",
    )
    .order("submitted_at", { ascending: false });
  if (result.error) throw new Error("Vendor review queue is temporarily unavailable.");
  return {
    ready: true as const,
    documentsReady: privateVendorDocumentsEnabled(),
    applications: (result.data ?? []) as VendorApplication[],
  };
}
async function rpc(caller: Caller, name: string, args: Record<string, unknown>) {
  if (!ready()) throw new Error("Vendor applications are not enabled for this environment.");
  return checkResult(await client(caller).rpc(name, args));
}
export async function submitVendorApplication(
  caller: Caller,
  input: {
    submissionKey: string;
    legalName: string;
    displayName: string;
    countryCode: string;
    businessDescription: string;
  },
) {
  const data = await rpc(caller, "submit_vendor_application", {
    p_submission_key: input.submissionKey,
    p_legal_name: input.legalName,
    p_display_name: input.displayName,
    p_country_code: input.countryCode,
    p_business_description: input.businessDescription,
  });
  return { id: String(data) };
}
export async function withdrawVendorApplication(
  caller: Caller,
  input: { applicationId: string; expectedVersion: number },
) {
  return {
    version: Number(
      await rpc(caller, "withdraw_vendor_application", {
        p_application: input.applicationId,
        p_expected_version: input.expectedVersion,
      }),
    ),
  };
}
export async function respondVendorApplication(
  caller: Caller,
  input: {
    applicationId: string;
    expectedVersion: number;
    response: string;
  },
) {
  return {
    version: Number(
      await rpc(caller, "respond_vendor_application", {
        p_application: input.applicationId,
        p_expected_version: input.expectedVersion,
        p_response: input.response,
      }),
    ),
  };
}
export async function uploadVendorApplicationDocument(
  caller: Caller,
  input: {
    applicationId: string;
    idempotencyKey: string;
    file: File;
    category: string;
    description: string;
  },
) {
  if (!ready()) throw new Error("Vendor applications are not enabled for this environment.");
  const result = await uploadPrivateVendorDocument(caller, input);
  return { id: result.id, state: result.state, version: result.version };
}
export async function archiveVendorApplicationDocument(
  caller: Caller,
  input: { attachmentId: string; expectedVersion: number },
) {
  if (!ready() || !privateVendorDocumentsEnabled())
    throw new Error("Private vendor documents are unavailable for this environment.");
  const result = await client(caller).rpc("archive_private_attachment", {
    p_attachment_id: input.attachmentId,
    p_expected_version: input.expectedVersion,
    p_reason: "business_request",
  });
  if (result.error || typeof result.data !== "number")
    throw new Error("The document changed or is not authorized for archive.");
  return { version: result.data };
}
export async function requestVendorApplicationInformation(
  caller: Caller,
  input: {
    applicationId: string;
    expectedVersion: number;
    request: string;
  },
) {
  if (!(await manager(caller))) throw new Error("Forbidden");
  return {
    version: Number(
      await rpc(caller, "request_vendor_application_information", {
        p_application: input.applicationId,
        p_expected_version: input.expectedVersion,
        p_request: input.request,
      }),
    ),
  };
}
export async function reviewVendorApplication(
  caller: Caller,
  input: {
    applicationId: string;
    expectedVersion: number;
    decision: "approved" | "rejected";
    reason: string;
  },
) {
  if (!(await manager(caller))) throw new Error("Forbidden");
  const data = await rpc(caller, "review_vendor_application", {
    p_application: input.applicationId,
    p_expected_version: input.expectedVersion,
    p_decision: input.decision,
    p_reason: input.reason,
  });
  return { vendorId: typeof data === "string" ? data : null };
}
