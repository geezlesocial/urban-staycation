import type { Caller } from "./access.server";
import { staffRole } from "./access.server";
import { currentPolicy } from "./policy.server";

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
  object_name: string;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  uploaded_at: string;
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
  if (!ready()) return { ready: false as const, applications: [] as VendorApplication[] };
  const result = await client(caller)
    .from("vendor_applications")
    .select(
      "id,applicant_user_id,legal_name,display_name,contact_email,country_code,business_description,status,version,information_request,applicant_response,submitted_at,updated_at,reviewed_at,decision_reason",
    )
    .eq("applicant_user_id", caller.userId)
    .order("submitted_at", { ascending: false });
  if (result.error) throw new Error("Vendor applications are temporarily unavailable.");
  return { ready: true as const, applications: (result.data ?? []) as VendorApplication[] };
}
export async function listVendorApplicationDocuments(caller: Caller, applicationId: string) {
  if (!ready()) return [] as VendorDocument[];
  const result = await client(caller)
    .from("vendor_application_documents")
    .select("id,application_id,object_name,original_filename,mime_type,size_bytes,uploaded_at")
    .eq("application_id", applicationId)
    .order("uploaded_at", { ascending: false });
  if (result.error) throw new Error("Private application documents are temporarily unavailable.");
  return (result.data ?? []) as VendorDocument[];
}
export async function listVendorReviewQueue(caller: Caller) {
  if (!(await manager(caller)))
    return { ready: false as const, applications: [] as VendorApplication[] };
  const result = await client(caller)
    .from("vendor_applications")
    .select(
      "id,applicant_user_id,legal_name,display_name,contact_email,country_code,business_description,status,version,information_request,applicant_response,submitted_at,updated_at,reviewed_at,decision_reason",
    )
    .order("submitted_at", { ascending: false });
  if (result.error) throw new Error("Vendor review queue is temporarily unavailable.");
  return { ready: true as const, applications: (result.data ?? []) as VendorApplication[] };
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
export async function registerVendorApplicationDocument(
  caller: Caller,
  input: {
    applicationId: string;
    objectName: string;
    originalFilename: string;
    mimeType: string;
    sizeBytes: number;
    sha256Hex: string;
  },
) {
  const data = await rpc(caller, "register_vendor_application_document", {
    p_application: input.applicationId,
    p_object_name: input.objectName,
    p_original_filename: input.originalFilename,
    p_mime_type: input.mimeType,
    p_size_bytes: input.sizeBytes,
    p_sha256_hex: input.sha256Hex,
  });
  return { id: String(data) };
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
