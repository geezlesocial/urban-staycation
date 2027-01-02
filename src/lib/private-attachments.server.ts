import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import type { Caller } from "./access.server";
import {
  detectPrivateAttachmentMime,
  privateAttachmentAbsoluteMaxBytes,
  privateAttachmentDownloadHeaders,
  privateAttachmentImageMaxBytes,
  privateAttachmentMimeTypes,
  safePrivateAttachmentFilename,
  type PrivateAttachmentMimeType,
} from "./private-attachment-policy";
import { isServiceRoleSupabaseKey } from "./supabase-key";

export type PrivateAttachmentContext =
  | "conversation"
  | "unit_task"
  | "guest_service_request"
  | "vendor_application"
  | "vendor_review_evidence"
  | "review_evidence";

export type PrivateReviewEvidence = {
  id: string;
  filename: string;
  mimeType: PrivateAttachmentMimeType | null;
  sizeBytes: number | null;
  state: string;
  version: number;
  createdAt: string;
  errorCode: string | null;
};

type RpcResult = { data: unknown; error: { code?: string; message?: string } | null };
type RpcClient = { rpc(name: string, args: Record<string, unknown>): Promise<RpcResult> };
type StorageFileResult = { data: Blob | null; error: { code?: string; message?: string } | null };
type StorageBucketClient = {
  upload(
    path: string,
    body: Uint8Array,
    options: { contentType: string; upsert: false; cacheControl: string },
  ): Promise<{ error: { code?: string; message?: string } | null }>;
  download(path: string): Promise<StorageFileResult>;
  remove(paths: string[]): Promise<{ error: { code?: string; message?: string } | null }>;
};
type PrivateStorageClient = {
  getBucket(id: string): Promise<{
    data: {
      public: boolean;
      file_size_limit: number | null;
      allowed_mime_types: string[] | null;
    } | null;
    error: { code?: string; message?: string } | null;
  }>;
  from(id: string): StorageBucketClient;
};
type PrivateAdminClient = RpcClient & { storage: PrivateStorageClient };
export type PrivateAttachmentAdminClient = PrivateAdminClient;

type UploadSummary = {
  id: string;
  state: string;
  version: number;
};

type UploadTarget = {
  bucket_id: string;
  object_key: string;
  expected_mime_type: PrivateAttachmentMimeType;
  expected_size_bytes: number;
};

type DownloadTarget = {
  context_kind?: PrivateAttachmentContext;
  bucket_id: string;
  object_key: string;
  mime_type: PrivateAttachmentMimeType;
  size_bytes: number;
  sha256_hex: string;
  original_filename: string;
};

export type PrivateAttachmentScanner = {
  engine: string;
  version: string;
  inspect(input: {
    bytes: Uint8Array;
    mimeType: PrivateAttachmentMimeType;
    sha256Hex: string;
  }): Promise<{
    verdict: "clean" | "malicious";
    engineVersion: string;
    signatureDatabaseVersion: string;
    signatureDatabaseUpdatedAt: string;
  }>;
};

export function privateAttachmentsEnabled() {
  const key = process.env["PRIVATE_ATTACHMENTS_SERVICE_ROLE_KEY"];
  const isolatedReuse =
    process.env["URBAN_ENV"] === "test" &&
    process.env["PRIVATE_ATTACHMENTS_ALLOW_SYNTHETIC_KEY_REUSE"] === "true";
  return Boolean(
    process.env["PRIVATE_ATTACHMENTS_ENABLED"] === "true" &&
    process.env["PRIVATE_ATTACHMENTS_MANAGED_RPC_READY"] === "true" &&
    process.env["PRIVATE_ATTACHMENTS_CREDENTIAL_APPROVED"] === "true" &&
    process.env["SUPABASE_URL"] &&
    isServiceRoleSupabaseKey(key) &&
    (key !== process.env["SUPABASE_SERVICE_ROLE_KEY"] || isolatedReuse),
  );
}

export function privateAttachmentCleanupEnabled() {
  return privateAttachmentsEnabled() && process.env["PRIVATE_ATTACHMENTS_CLEANUP_READY"] === "true";
}

export function privateOperationalAttachmentsEnabled() {
  return (
    privateAttachmentsEnabled() &&
    process.env["PRIVATE_OPERATIONAL_ATTACHMENTS_READY"] === "true" &&
    process.env["MANAGED_UNIT_LIFECYCLE_RPC_READY"] === "true"
  );
}

export function privateVendorDocumentsEnabled() {
  return (
    privateAttachmentsEnabled() &&
    process.env["MANAGED_VENDOR_APPLICATION_RPC_READY"] === "true" &&
    process.env["PRIVATE_VENDOR_DOCUMENTS_READY"] === "true"
  );
}

export function privateReviewEvidenceEnabled() {
  return (
    privateAttachmentsEnabled() &&
    process.env["MANAGED_REVIEW_EVIDENCE_RPC_READY"] === "true" &&
    process.env["PRIVATE_REVIEW_EVIDENCE_READY"] === "true"
  );
}

function privateAttachmentContextEnabled(contextKind: PrivateAttachmentContext) {
  if (contextKind === "conversation")
    return process.env["VITE_CHAT_ATTACHMENTS"] === "true" && privateAttachmentsEnabled();
  if (contextKind === "unit_task" || contextKind === "guest_service_request")
    return privateOperationalAttachmentsEnabled();
  if (contextKind === "vendor_application") return privateVendorDocumentsEnabled();
  if (contextKind === "review_evidence") return privateReviewEvidenceEnabled();
  return false;
}

function createStorageFetch(key: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) new Headers(init.headers).forEach((value, name) => headers.set(name, value));
    if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`)
      headers.delete("Authorization");
    headers.set("apikey", key);
    return fetch(input, { ...init, headers });
  };
}

function adminClient(): PrivateAdminClient {
  if (!privateAttachmentsEnabled())
    throw new Error("Private attachments are not enabled for this environment.");
  const client = createClient(
    process.env["SUPABASE_URL"]!,
    process.env["PRIVATE_ATTACHMENTS_SERVICE_ROLE_KEY"]!,
    {
      global: {
        fetch: createStorageFetch(process.env["PRIVATE_ATTACHMENTS_SERVICE_ROLE_KEY"]!),
      },
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    },
  );
  return client as unknown as PrivateAdminClient;
}

function callerClient(caller: Caller) {
  return caller.supabase as unknown as RpcClient;
}

export async function preparePrivateAttachmentBytes(file: File) {
  if (!(file instanceof File)) throw new Error("Choose a supported attachment.");
  if (file.size < 1 || file.size > privateAttachmentAbsoluteMaxBytes)
    throw new Error("The attachment exceeds the 15 MB upload limit.");
  const input = Buffer.from(await file.arrayBuffer());
  const actual = detectPrivateAttachmentMime(input);
  if (!actual || file.type.toLowerCase() !== actual)
    throw new Error("The file contents do not match a supported attachment type.");
  const filename = safePrivateAttachmentFilename(file.name, actual);
  if (!filename) throw new Error("Use a simple filename with the matching file extension.");
  if (actual === "application/pdf") {
    const tail = input.subarray(Math.max(0, input.length - 2048));
    if (!tail.includes(Buffer.from("%%EOF"))) throw new Error("The PDF is incomplete or invalid.");
    return { bytes: input, mimeType: actual, filename };
  }

  const decoder = sharp(input, { failOn: "warning", limitInputPixels: 25_000_000 });
  const metadata = await decoder.metadata();
  const expectedFormat = actual === "image/jpeg" ? "jpeg" : actual.slice("image/".length);
  if (
    metadata.format !== expectedFormat ||
    !metadata.width ||
    !metadata.height ||
    metadata.width > 8192 ||
    metadata.height > 8192 ||
    metadata.width * metadata.height > 25_000_000 ||
    (metadata.pages ?? 1) !== 1
  )
    throw new Error("The image is invalid or exceeds the safe image-processing limits.");
  const sanitized = await (
    actual === "image/jpeg"
      ? sharp(input, { failOn: "warning", limitInputPixels: 25_000_000 })
          .rotate()
          .jpeg({ quality: 88 })
      : actual === "image/png"
        ? sharp(input, { failOn: "warning", limitInputPixels: 25_000_000 })
            .rotate()
            .png({ compressionLevel: 9 })
        : sharp(input, { failOn: "warning", limitInputPixels: 25_000_000 })
            .rotate()
            .webp({ quality: 88, effort: 4 })
  ).toBuffer();
  if (!sanitized.length || sanitized.length > privateAttachmentImageMaxBytes)
    throw new Error("The sanitized image exceeds the 10 MB storage limit.");
  return { bytes: sanitized, mimeType: actual, filename };
}

function parseSummary(value: unknown): UploadSummary {
  const first = Array.isArray(value) ? value[0] : value;
  if (
    !first ||
    typeof first !== "object" ||
    !("attachment_id" in first) ||
    typeof first.attachment_id !== "string" ||
    !("lifecycle_state" in first) ||
    typeof first.lifecycle_state !== "string" ||
    !("attachment_version" in first) ||
    typeof first.attachment_version !== "number"
  )
    throw new Error("Private attachment session could not be created.");
  return {
    id: first.attachment_id,
    state: first.lifecycle_state,
    version: first.attachment_version,
  };
}

async function requirePrivateBucket(client: PrivateAdminClient) {
  const result = await client.storage.getBucket("private-attachments");
  const bucket = result.data;
  if (
    result.error ||
    !bucket ||
    bucket.public ||
    bucket.file_size_limit !== privateAttachmentAbsoluteMaxBytes ||
    [...(bucket.allowed_mime_types ?? [])].sort().join(",") !==
      ["application/pdf", "image/jpeg", "image/png", "image/webp"].join(",")
  )
    throw new Error("Private attachment storage is unavailable or misconfigured.");
}

function bytesMatch(actual: Uint8Array, expected: Uint8Array) {
  return actual.length === expected.length && Buffer.from(actual).equals(Buffer.from(expected));
}

async function uploadPrivateAttachmentFromRpc(
  caller: Caller,
  input: {
    contextKind: PrivateAttachmentContext;
    contextId: string;
    idempotencyKey: string;
    file: File;
  },
  rpcName: string,
  rpcArgs: (
    prepared: Awaited<ReturnType<typeof preparePrivateAttachmentBytes>>,
    digest: string,
  ) => Record<string, unknown>,
): Promise<UploadSummary> {
  const prepared = await preparePrivateAttachmentBytes(input.file);
  const digest = createHash("sha256").update(prepared.bytes).digest("hex");
  const begin = await callerClient(caller).rpc(rpcName, rpcArgs(prepared, digest));
  if (begin.error) throw new Error("The parent record does not allow this attachment upload.");
  const session = parseSummary(begin.data);
  if (session.state !== "uploading") return session;

  const admin = adminClient();
  await requirePrivateBucket(admin);
  const targetResult = await admin.rpc("private_attachment_upload_target", {
    p_attachment_id: session.id,
  });
  if (targetResult.error || !Array.isArray(targetResult.data) || targetResult.data.length !== 1)
    throw new Error("The private upload session expired or changed.");
  const target = targetResult.data[0] as UploadTarget;
  if (
    target.bucket_id !== "private-attachments" ||
    target.expected_mime_type !== prepared.mimeType ||
    target.expected_size_bytes !== prepared.bytes.length ||
    !target.object_key.startsWith(`${input.contextKind}/${input.contextId}/`)
  )
    throw new Error("The private upload session failed its scope check.");

  const bucket = admin.storage.from(target.bucket_id);
  const prior = await bucket.download(target.object_key);
  if (prior.data) {
    const priorBytes = Buffer.from(await prior.data.arrayBuffer());
    if (!bytesMatch(priorBytes, prepared.bytes))
      throw new Error("An upload retry found different bytes. The file remains quarantined.");
  } else {
    const uploaded = await bucket.upload(target.object_key, prepared.bytes, {
      contentType: prepared.mimeType,
      upsert: false,
      cacheControl: "0",
    });
    if (uploaded.error) {
      // Keep the durable session for bounded retry/expiry handling. A timeout
      // can be ambiguous, so this path never deletes an object automatically.
      throw new Error("The private upload did not complete. Retry the same request safely.");
    }
  }

  const stored = await bucket.download(target.object_key);
  if (stored.error || !stored.data)
    throw new Error("Stored attachment verification is pending; access remains blocked.");
  const storedBytes = Buffer.from(await stored.data.arrayBuffer());
  const storedDigest = createHash("sha256").update(storedBytes).digest("hex");
  if (!bytesMatch(storedBytes, prepared.bytes) || storedDigest !== digest)
    throw new Error("Stored attachment integrity verification failed; access remains blocked.");

  const finalized = await admin.rpc("finalize_private_attachment_upload", {
    p_attachment_id: session.id,
    p_actual_mime_type: prepared.mimeType,
    p_actual_size_bytes: storedBytes.length,
    p_sha256_hex: storedDigest,
  });
  if (finalized.error)
    throw new Error("The file is stored but remains unavailable pending review.");
  return { ...session, state: "quarantined", version: Number(finalized.data) };
}

export async function uploadPrivateAttachment(
  caller: Caller,
  input: {
    contextKind: PrivateAttachmentContext;
    contextId: string;
    idempotencyKey: string;
    file: File;
  },
): Promise<UploadSummary> {
  if (input.contextKind === "vendor_application" || input.contextKind === "review_evidence")
    throw new Error("Restricted evidence requires its context-specific upload contract.");
  return uploadPrivateAttachmentFromRpc(
    caller,
    input,
    "begin_private_attachment_upload",
    (prepared, digest) => ({
      p_context_kind: input.contextKind,
      p_context_id: input.contextId,
      p_idempotency_key: input.idempotencyKey,
      p_original_filename: prepared.filename,
      p_expected_size: prepared.bytes.length,
      p_expected_mime: prepared.mimeType,
      p_expected_sha256_hex: digest,
    }),
  );
}

export async function uploadPrivateVendorDocument(
  caller: Caller,
  input: {
    applicationId: string;
    idempotencyKey: string;
    file: File;
    category: string;
    description: string;
  },
): Promise<UploadSummary> {
  if (!privateVendorDocumentsEnabled())
    throw new Error(
      "Private vendor documents are unavailable until their acceptance gate is open.",
    );
  return uploadPrivateAttachmentFromRpc(
    caller,
    {
      contextKind: "vendor_application",
      contextId: input.applicationId,
      idempotencyKey: input.idempotencyKey,
      file: input.file,
    },
    "begin_vendor_application_document_upload",
    (prepared, digest) => ({
      p_application: input.applicationId,
      p_idempotency_key: input.idempotencyKey,
      p_original_filename: prepared.filename,
      p_expected_size: prepared.bytes.length,
      p_expected_mime: prepared.mimeType,
      p_expected_sha256_hex: digest,
      p_document_category: input.category,
      p_document_description: input.description,
    }),
  );
}

export async function uploadPrivateReviewEvidence(
  caller: Caller,
  input: {
    reviewId: string;
    idempotencyKey: string;
    file: File;
    category: string;
    description: string;
  },
): Promise<UploadSummary> {
  if (!privateReviewEvidenceEnabled())
    throw new Error("Private review evidence is unavailable until its acceptance gate is open.");
  return uploadPrivateAttachmentFromRpc(
    caller,
    {
      contextKind: "review_evidence",
      contextId: input.reviewId,
      idempotencyKey: input.idempotencyKey,
      file: input.file,
    },
    "begin_private_review_evidence_upload",
    (prepared, digest) => ({
      p_review: input.reviewId,
      p_idempotency_key: input.idempotencyKey,
      p_original_filename: prepared.filename,
      p_expected_size: prepared.bytes.length,
      p_expected_mime: prepared.mimeType,
      p_expected_sha256_hex: digest,
      p_evidence_category: input.category,
      p_description: input.description,
    }),
  );
}

export async function listPrivateReviewEvidence(caller: Caller, reviewId: string) {
  if (!privateReviewEvidenceEnabled())
    return { ready: false as const, attachments: [] as PrivateReviewEvidence[] };
  const result = await callerClient(caller).rpc("list_private_attachments", {
    p_context_kind: "review_evidence",
    p_context_id: reviewId,
  });
  if (result.error || !Array.isArray(result.data))
    throw new Error("Authorized private review evidence could not be loaded.");
  const attachments = result.data.map((row) => {
    if (!row || typeof row !== "object") throw new Error("Review evidence metadata is invalid.");
    const item = row as Record<string, unknown>;
    if (
      typeof item["id"] !== "string" ||
      item["context_kind"] !== "review_evidence" ||
      item["context_id"] !== reviewId ||
      typeof item["original_filename"] !== "string" ||
      typeof item["lifecycle_state"] !== "string" ||
      typeof item["version"] !== "number" ||
      typeof item["created_at"] !== "string"
    )
      throw new Error("Review evidence metadata is invalid.");
    const mimeType =
      typeof item["actual_mime_type"] === "string" &&
      (privateAttachmentMimeTypes as readonly string[]).includes(item["actual_mime_type"])
        ? (item["actual_mime_type"] as PrivateAttachmentMimeType)
        : null;
    const size = item["actual_size_bytes"];
    return {
      id: item["id"],
      filename:
        mimeType && safePrivateAttachmentFilename(item["original_filename"], mimeType)
          ? item["original_filename"]
          : "Private review evidence",
      mimeType,
      sizeBytes:
        typeof size === "number" || (typeof size === "string" && /^\d+$/u.test(size))
          ? Number(size)
          : null,
      state: item["lifecycle_state"],
      version: item["version"],
      createdAt: item["created_at"],
      errorCode: typeof item["safe_error_code"] === "string" ? item["safe_error_code"] : null,
    } satisfies PrivateReviewEvidence;
  });
  return { ready: true as const, attachments };
}

export async function archivePrivateReviewEvidence(
  caller: Caller,
  input: {
    attachmentId: string;
    expectedVersion: number;
    reason: "customer_request" | "business_request";
  },
) {
  if (!privateReviewEvidenceEnabled())
    throw new Error("Private review evidence is unavailable until its acceptance gate is open.");
  const result = await callerClient(caller).rpc("archive_private_attachment", {
    p_attachment_id: input.attachmentId,
    p_expected_version: input.expectedVersion,
    p_reason: input.reason,
  });
  if (result.error || typeof result.data !== "number")
    throw new Error("The evidence changed or is not authorized to be archived.");
  return { version: result.data };
}

export async function privateAttachmentDownload(
  caller: Caller,
  attachmentId: string,
  expectedContext?: PrivateAttachmentContext,
) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(attachmentId)
  )
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const authorization = await callerClient(caller).rpc("authorize_private_attachment_download", {
    p_attachment_id: attachmentId,
  });
  if (authorization.error || authorization.data !== true)
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const admin = adminClient();
  let targetResult = await admin.rpc("private_attachment_delivery_target", {
    p_attachment_id: attachmentId,
  });
  if (targetResult.error || !Array.isArray(targetResult.data) || targetResult.data.length !== 1) {
    const legacy = await admin.rpc("private_attachment_storage_target", {
      p_attachment_id: attachmentId,
    });
    if (!legacy.error && Array.isArray(legacy.data) && legacy.data.length === 1) {
      targetResult = {
        data: [{ ...legacy.data[0], context_kind: expectedContext ?? "unit_task" }],
        error: null,
      };
    }
  }
  if (targetResult.error || !Array.isArray(targetResult.data) || targetResult.data.length !== 1)
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const target = targetResult.data[0] as DownloadTarget;
  if (!target.context_kind || !privateAttachmentContextEnabled(target.context_kind))
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const stored = await admin.storage.from(target.bucket_id).download(target.object_key);
  if (stored.error || !stored.data)
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const bytes = Buffer.from(await stored.data.arrayBuffer());
  if (
    bytes.length !== target.size_bytes ||
    createHash("sha256").update(bytes).digest("hex") !== target.sha256_hex ||
    detectPrivateAttachmentMime(bytes) !== target.mime_type
  )
    return new Response("Attachment integrity check failed", {
      status: 503,
      headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  const stillAuthorized = await callerClient(caller).rpc("authorize_private_attachment_download", {
    p_attachment_id: attachmentId,
  });
  if (stillAuthorized.error || stillAuthorized.data !== true)
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const audit = await admin.rpc("record_private_attachment_download", {
    p_attachment_id: attachmentId,
    p_actor: caller.userId,
  });
  if (audit.error || audit.data !== true)
    return new Response("Attachment access could not be recorded", {
      status: 503,
      headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  const headers = privateAttachmentDownloadHeaders(target.original_filename, target.mime_type);
  headers.set("Content-Length", String(bytes.length));
  return new Response(bytes, { status: 200, headers });
}

export async function listOperationalPrivateAttachments(
  caller: Caller,
  contextKind: Extract<PrivateAttachmentContext, "unit_task" | "guest_service_request">,
  contextId: string,
) {
  if (!privateOperationalAttachmentsEnabled()) return { ready: false as const, attachments: [] };
  const result = await callerClient(caller).rpc("list_private_attachments", {
    p_context_kind: contextKind,
    p_context_id: contextId,
  });
  if (result.error || !Array.isArray(result.data))
    throw new Error("Authorized operational attachments could not be loaded.");
  const attachments = result.data.map((row) => {
    if (!row || typeof row !== "object") throw new Error("Attachment metadata is invalid.");
    const item = row as Record<string, unknown>;
    if (
      typeof item["id"] !== "string" ||
      item["context_kind"] !== contextKind ||
      item["context_id"] !== contextId ||
      typeof item["original_filename"] !== "string" ||
      typeof item["lifecycle_state"] !== "string" ||
      typeof item["version"] !== "number" ||
      typeof item["created_at"] !== "string"
    )
      throw new Error("Attachment metadata is invalid.");
    const mimeType =
      typeof item["actual_mime_type"] === "string" &&
      (privateAttachmentMimeTypes as readonly string[]).includes(item["actual_mime_type"])
        ? (item["actual_mime_type"] as PrivateAttachmentMimeType)
        : null;
    const originalFilename = item["original_filename"];
    return {
      id: item["id"],
      contextKind,
      contextId,
      filename:
        mimeType &&
        typeof originalFilename === "string" &&
        safePrivateAttachmentFilename(originalFilename, mimeType)
          ? originalFilename
          : "Private attachment",
      mimeType,
      sizeBytes:
        typeof item["actual_size_bytes"] === "number" ||
        (typeof item["actual_size_bytes"] === "string" && /^\d+$/u.test(item["actual_size_bytes"]))
          ? Number(item["actual_size_bytes"])
          : null,
      state: item["lifecycle_state"],
      version: item["version"],
      createdAt: item["created_at"],
      errorCode: typeof item["safe_error_code"] === "string" ? item["safe_error_code"] : null,
    };
  });
  return { ready: true as const, attachments };
}

export async function uploadOperationalPrivateAttachment(
  caller: Caller,
  input: {
    contextKind: Extract<PrivateAttachmentContext, "unit_task" | "guest_service_request">;
    contextId: string;
    idempotencyKey: string;
    file: File;
  },
) {
  if (!privateOperationalAttachmentsEnabled())
    throw new Error(
      "Operational attachment upload is unavailable until its acceptance gate is open.",
    );
  const result = await uploadPrivateAttachment(caller, input);
  return { id: result.id, state: result.state, version: result.version };
}

export async function archiveOperationalPrivateAttachment(
  caller: Caller,
  input: {
    attachmentId: string;
    expectedVersion: number;
    reason: "customer_request" | "business_request";
  },
) {
  if (!privateOperationalAttachmentsEnabled())
    throw new Error(
      "Operational attachment archive is unavailable until its acceptance gate is open.",
    );
  const result = await callerClient(caller).rpc("archive_private_attachment", {
    p_attachment_id: input.attachmentId,
    p_expected_version: input.expectedVersion,
    p_reason: input.reason,
  });
  if (result.error || typeof result.data !== "number")
    throw new Error("The attachment changed or is not authorized for archive.");
  return { version: result.data };
}

export async function processPrivateAttachmentInspection(scanner?: PrivateAttachmentScanner) {
  if (
    !privateAttachmentsEnabled() ||
    process.env["PRIVATE_ATTACHMENTS_SCANNER_READY"] !== "true" ||
    !scanner
  )
    return { status: "scanner_unavailable" as const };
  const admin = adminClient();
  const workerId = `private-attachments-${process.pid}`;
  const leaseToken = randomUUID();
  const claimed = await admin.rpc("claim_private_attachment_inspection", {
    p_worker_id: workerId,
    p_lease_token: leaseToken,
    p_lease_seconds: 120,
  });
  if (claimed.error) throw new Error("Private inspection queue is unavailable.");
  if (!Array.isArray(claimed.data) || claimed.data.length === 0)
    return { status: "empty" as const };
  const job = claimed.data[0] as {
    job_id: string;
    attachment_id: string;
    object_key: string;
    mime_type: PrivateAttachmentMimeType;
    size_bytes: number;
    sha256_hex: string;
  };
  try {
    const file = await admin.storage.from("private-attachments").download(job.object_key);
    if (file.error || !file.data) throw new Error("storage_unavailable");
    const bytes = Buffer.from(await file.data.arrayBuffer());
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (bytes.length !== job.size_bytes || digest !== job.sha256_hex)
      throw new Error("stored_integrity_mismatch");
    const inspection = await scanner.inspect({ bytes, mimeType: job.mime_type, sha256Hex: digest });
    const afterScan = await admin.storage.from("private-attachments").download(job.object_key);
    if (afterScan.error || !afterScan.data) throw new Error("storage_unavailable");
    const afterBytes = Buffer.from(await afterScan.data.arrayBuffer());
    if (
      afterBytes.length !== job.size_bytes ||
      createHash("sha256").update(afterBytes).digest("hex") !== digest
    )
      throw new Error("stored_integrity_mismatch");
    if (
      inspection.engineVersion !== scanner.version ||
      !/^(main-[0-9]+\.)?daily-[0-9]+(\.bytecode-[0-9]+)?$/u.test(
        inspection.signatureDatabaseVersion,
      ) ||
      !Number.isFinite(Date.parse(inspection.signatureDatabaseUpdatedAt))
    )
      throw new Error("scanner_result_invalid");
    const finished = await admin.rpc("finish_private_attachment_inspection", {
      p_job_id: job.job_id,
      p_worker_id: workerId,
      p_lease_token: leaseToken,
      p_verdict: inspection.verdict,
      p_engine: scanner.engine,
      p_engine_version: inspection.engineVersion,
      p_scanned_sha256_hex: digest,
      p_signature_database_version: inspection.signatureDatabaseVersion,
      p_signature_database_updated_at: inspection.signatureDatabaseUpdatedAt,
    });
    if (finished.error) throw new Error("inspection_result_rejected");
    return {
      status: finished.data as "available" | "rejected",
      attachmentId: job.attachment_id,
    };
  } catch (error) {
    const safeCode =
      error instanceof Error && /^[a-z0-9_-]{1,80}$/.test(error.message)
        ? error.message
        : "inspection_unavailable";
    const failed = await admin.rpc("fail_private_attachment_inspection", {
      p_job_id: job.job_id,
      p_worker_id: workerId,
      p_lease_token: leaseToken,
      p_safe_error_code: safeCode,
    });
    if (failed.error)
      throw new Error("Inspection outcome is ambiguous; the lease will expire safely.");
    return { status: failed.data as "quarantined" | "failed", attachmentId: job.attachment_id };
  }
}

function storageObjectNotFound(
  error: { code?: string; status?: number; statusCode?: string } | null,
) {
  return Boolean(
    error &&
    (error.status === 404 ||
      error.statusCode === "404" ||
      ["not_found", "object_not_found"].includes(error.code ?? "")),
  );
}

export async function processPrivateAttachmentUploadCleanup(client?: PrivateAdminClient) {
  if (!privateAttachmentCleanupEnabled()) return { status: "cleanup_unavailable" as const };
  const admin = client ?? adminClient();
  const workerId = `private-attachment-cleanup-${process.pid}`;
  const leaseToken = randomUUID();
  const claimed = await admin.rpc("claim_private_attachment_upload_cleanup", {
    p_worker_id: workerId,
    p_lease_token: leaseToken,
    p_lease_seconds: 120,
  });
  if (claimed.error) throw new Error("Private attachment cleanup queue is unavailable.");
  if (!Array.isArray(claimed.data) || claimed.data.length === 0)
    return { status: "empty" as const };
  const job = claimed.data[0] as {
    job_id: string;
    attachment_id: string;
    context_id: string;
    worker_id: string;
    lease_token: string;
    bucket_id: string;
    object_key: string;
    expected_mime_type: PrivateAttachmentMimeType;
    expected_size_bytes: number;
    attempt: number;
  };
  const expectedObjectKey = `conversation/${job.context_id}/${job.attachment_id}`;
  let retryable = true;
  let safeCode = "cleanup_storage_unavailable";
  try {
    if (
      job.worker_id !== workerId ||
      job.lease_token !== leaseToken ||
      job.bucket_id !== "private-attachments" ||
      job.object_key !== expectedObjectKey ||
      !Number.isInteger(job.expected_size_bytes) ||
      job.expected_size_bytes < 1 ||
      job.expected_size_bytes > privateAttachmentAbsoluteMaxBytes
    ) {
      retryable = false;
      safeCode = "cleanup_target_invalid";
      throw new Error(safeCode);
    }

    const storage = admin.storage.from(job.bucket_id);
    const current = await storage.download(job.object_key);
    if (!(current.error && storageObjectNotFound(current.error))) {
      if (current.error || !current.data) throw new Error("cleanup_storage_read_failed");
      const bytes = Buffer.from(await current.data.arrayBuffer());
      if (
        bytes.length !== job.expected_size_bytes ||
        detectPrivateAttachmentMime(bytes) !== job.expected_mime_type
      ) {
        retryable = false;
        safeCode = "cleanup_object_integrity_conflict";
        throw new Error(safeCode);
      }

      const removed = await storage.remove([job.object_key]);
      if (removed.error) {
        const afterAmbiguousRemove = await storage.download(job.object_key);
        if (!(afterAmbiguousRemove.error && storageObjectNotFound(afterAmbiguousRemove.error)))
          throw new Error("cleanup_storage_remove_failed");
      }
      const after = await storage.download(job.object_key);
      if (!after.error || !storageObjectNotFound(after.error))
        throw new Error("cleanup_storage_verify_failed");
    }

    const completed = await admin.rpc("complete_private_attachment_upload_cleanup", {
      p_job_id: job.job_id,
      p_worker_id: workerId,
      p_lease_token: leaseToken,
    });
    if (completed.error || completed.data !== true) throw new Error("cleanup_completion_ambiguous");
    return { status: "complete" as const };
  } catch {
    const failed = await admin.rpc("fail_private_attachment_upload_cleanup", {
      p_job_id: job.job_id,
      p_worker_id: workerId,
      p_lease_token: leaseToken,
      p_safe_error_code: safeCode,
      p_retryable: retryable,
    });
    if (failed.error)
      throw new Error("Cleanup outcome is ambiguous; its lease will expire safely.");
    return {
      status: failed.data === "queued" ? ("retry_scheduled" as const) : ("failed" as const),
    };
  }
}
