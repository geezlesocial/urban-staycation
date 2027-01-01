import { createClient } from "@supabase/supabase-js";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import {
  configuredRemoteImportKeyring,
  openRemoteImportSource,
} from "../src/lib/remote-media-import-crypto.server.ts";
import {
  configuredRemoteImportHosts,
  downloadRemoteMedia,
  remoteMediaImportEnabled,
  type RemoteMediaResult,
} from "../src/lib/remote-media-import.server.ts";
import { isServiceRoleSupabaseKey } from "../src/lib/supabase-key.ts";

const maxVideoBytes = 25 * 1024 * 1024;
const maxImageBytes = 5 * 1024 * 1024;
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const sourceHostPattern =
  /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

type ClaimedImport = {
  job_id: string;
  actor_user_id: string;
  target_kind: "property" | "unit" | "cms";
  property_id: string | null;
  unit_id: string | null;
  cms_key: string | null;
  bucket: "property-images" | "cms-media";
  source_host: string;
  source_ciphertext_hex: string;
  source_iv_hex: string;
  source_auth_tag_hex: string;
  source_key_id: string;
  title: string;
  alt_text: string;
  caption: string;
  category: string;
  tags: string[];
  worker_id: string;
  lease_token: string;
  attempt: number;
  staged_object_path: string | null;
  cancel_requested: boolean;
};

type StorageResponse<T> = { data: T | null; error: { code?: string; message?: string } | null };
export type RemoteImportWorkerClient = {
  rpc(name: string, args: Record<string, unknown>): Promise<StorageResponse<unknown>>;
  storage: {
    from(bucket: string): {
      upload(
        path: string,
        body: Buffer,
        options: { contentType: string; upsert: false },
      ): Promise<{ error: { message?: string } | null }>;
      download(path: string): Promise<StorageResponse<Blob>>;
      remove(paths: string[]): Promise<{ error: { message?: string } | null }>;
    };
  };
};

type WorkerDependencies = {
  decrypt: (job: ClaimedImport) => string;
  download: (url: string) => Promise<RemoteMediaResult>;
};

export function checkedRemoteImportClaim(value: unknown, workerId: string): ClaimedImport | null {
  if (value === null) return null;
  const item = Array.isArray(value) ? (value.length === 1 ? value[0] : undefined) : value;
  if (!item || typeof item !== "object") throw new Error("remote_import_claim_invalid");
  const claim = item as Partial<ClaimedImport>;
  if (
    !uuidPattern.test(claim.job_id ?? "") ||
    !uuidPattern.test(claim.actor_user_id ?? "") ||
    !["property", "unit", "cms"].includes(claim.target_kind ?? "") ||
    !["property-images", "cms-media"].includes(claim.bucket ?? "") ||
    claim.worker_id !== workerId ||
    !uuidPattern.test(claim.lease_token ?? "") ||
    !Number.isInteger(claim.attempt) ||
    claim.attempt! < 1 ||
    claim.attempt! > 5 ||
    !sourceHostPattern.test(claim.source_host ?? "") ||
    !/^(?:[0-9a-f]{2}){1,4096}$/.test(claim.source_ciphertext_hex ?? "") ||
    !/^[0-9a-f]{24}$/.test(claim.source_iv_hex ?? "") ||
    !/^[0-9a-f]{32}$/.test(claim.source_auth_tag_hex ?? "") ||
    !/^[A-Za-z0-9_-]{1,40}$/.test(claim.source_key_id ?? "") ||
    !Array.isArray(claim.tags) ||
    claim.tags.length > 20 ||
    claim.tags.some((tag) => typeof tag !== "string" || tag.length < 1 || tag.length > 32) ||
    typeof claim.title !== "string" ||
    claim.title.trim().length < 1 ||
    claim.title.length > 180 ||
    typeof claim.alt_text !== "string" ||
    claim.alt_text.trim().length < 1 ||
    claim.alt_text.length > 120 ||
    typeof claim.caption !== "string" ||
    claim.caption.length > 2000 ||
    typeof claim.category !== "string" ||
    ![
      "general",
      "property",
      "interior",
      "amenity",
      "brand",
      "destination",
      "offer",
      "editorial",
    ].includes(claim.category) ||
    typeof claim.cancel_requested !== "boolean" ||
    !(claim.staged_object_path === null || typeof claim.staged_object_path === "string")
  )
    throw new Error("remote_import_claim_invalid");
  if (
    (claim.target_kind === "property" &&
      (!uuidPattern.test(claim.property_id ?? "") ||
        claim.unit_id ||
        claim.cms_key ||
        claim.bucket !== "property-images")) ||
    (claim.target_kind === "unit" &&
      (!uuidPattern.test(claim.property_id ?? "") ||
        !uuidPattern.test(claim.unit_id ?? "") ||
        claim.cms_key ||
        claim.bucket !== "property-images")) ||
    (claim.target_kind === "cms" &&
      (claim.property_id || claim.unit_id || !claim.cms_key || claim.bucket !== "cms-media"))
  )
    throw new Error("remote_import_claim_scope_invalid");
  const checked = claim as ClaimedImport;
  if (
    checked.staged_object_path !== null &&
    !validRemoteImportObjectPath(
      checked.bucket,
      checked.staged_object_path,
      checked.job_id,
      checked.target_kind,
      checked.property_id,
      checked.unit_id,
      checked.actor_user_id,
    )
  )
    throw new Error("remote_import_claim_stage_invalid");
  return checked;
}

function validRemoteImportObjectPath(
  bucket: string,
  path: string,
  jobId: string,
  targetKind: ClaimedImport["target_kind"],
  propertyId: string | null,
  unitId: string | null,
  actorId: string,
) {
  const segments = path.split("/");
  const name = segments.at(-1) ?? "";
  const extensions =
    bucket === "cms-media" ? ["jpg", "png", "webp"] : ["jpg", "png", "webp", "mp4", "mov", "webm"];
  if (!extensions.some((extension) => name.toLowerCase() === `${jobId}.${extension}`)) return false;
  if (targetKind === "cms")
    return bucket === "cms-media" && segments.length === 2 && segments[0] === actorId;
  if (targetKind === "unit")
    return (
      bucket === "property-images" &&
      Boolean(propertyId && unitId) &&
      segments.length === 4 &&
      segments[0] === propertyId &&
      segments[1] === "units" &&
      segments[2] === unitId
    );
  return (
    bucket === "property-images" &&
    Boolean(propertyId) &&
    segments.length === 2 &&
    segments[0] === propertyId
  );
}

function extensionFor(result: RemoteMediaResult) {
  if (result.mimeType === "image/jpeg") return "jpg";
  if (result.mimeType === "image/png") return "png";
  if (result.mimeType === "image/webp") return "webp";
  if (result.mimeType === "video/quicktime") return "mov";
  return result.mimeType.slice("video/".length);
}

export function remoteImportObjectPath(job: ClaimedImport, result: RemoteMediaResult) {
  const name = `${job.job_id}.${extensionFor(result)}`;
  if (job.target_kind === "cms") return `${job.actor_user_id}/${name}`;
  if (job.target_kind === "unit") return `${job.property_id}/units/${job.unit_id}/${name}`;
  return `${job.property_id}/${name}`;
}

function safeFailure(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  const rejected =
    /not allowed|outside the approved|disallowed network|not a supported|unsupported|exceeds its supported|malformed|animated|empty|compressed or transformed|direct media file|permission|signature|TLS|mismatch|conflict/i.test(
      message,
    );
  return {
    rejected,
    retryable: !rejected,
    code: rejected ? "remote_media_rejected" : "remote_media_unavailable",
  };
}

async function verifiedUpload(
  client: RemoteImportWorkerClient,
  job: ClaimedImport,
  path: string,
  result: RemoteMediaResult,
) {
  const bucket = client.storage.from(job.bucket);
  const uploaded = await bucket.upload(path, result.bytes, {
    contentType: result.mimeType,
    upsert: false,
  });
  // Verify the persisted object even when upload reports an error: storage may
  // have accepted the bytes before the response was interrupted.
  const stored = await bucket.download(path);
  if (!stored.data) {
    if (uploaded.error) throw new Error("remote_import_storage_write_failed");
    throw new Error("remote_import_storage_verification_failed");
  }
  if (stored.data.size !== result.byteLength || stored.data.size > maxVideoBytes) {
    throw new Error("remote_import_storage_conflict");
  }
  const digest = createHash("sha256")
    .update(Buffer.from(await stored.data.arrayBuffer()))
    .digest("hex");
  if (digest !== result.sha256) throw new Error("remote_import_storage_conflict");
  return uploaded.error === null;
}

export async function processRemoteImportClaim(
  client: RemoteImportWorkerClient,
  rawClaim: unknown,
  workerId: string,
  dependencies: WorkerDependencies,
) {
  const job = checkedRemoteImportClaim(rawClaim, workerId);
  if (!job) return false;
  const finish = async (outcome: "failed" | "rejected", retryable: boolean, code: string) => {
    const response = await client.rpc("media_remote_import_finish", {
      p_job: job.job_id,
      p_lease: job.lease_token,
      p_outcome: outcome,
      p_retryable: retryable,
      p_safe_error_code: code,
    });
    if (response.error) throw new Error("remote_import_finish_unavailable");
  };
  try {
    if (job.cancel_requested) {
      await finish("failed", false, "cancelled_by_operator");
      return true;
    }
    if (job.staged_object_path) {
      const removed = await client.storage.from(job.bucket).remove([job.staged_object_path]);
      if (removed.error) throw new Error("remote_import_staged_cleanup_failed");
      const cleared = await client.rpc("media_remote_import_clear_staged_object", {
        p_job: job.job_id,
        p_object_path: job.staged_object_path,
        p_lease: job.lease_token,
      });
      if (cleared.error || cleared.data !== true)
        throw new Error("remote_import_staged_cleanup_failed");
    }
    const source = dependencies.decrypt(job);
    const url = new URL(source);
    if (url.hostname.toLowerCase() !== job.source_host || url.protocol !== "https:")
      throw new Error("remote_import_source_host_mismatch");
    const result = await dependencies.download(source);
    if (result.sourceHost !== job.source_host)
      throw new Error("remote_import_source_host_mismatch");
    if (
      result.byteLength !== result.bytes.length ||
      result.byteLength > (result.kind === "image" ? maxImageBytes : maxVideoBytes)
    )
      throw new Error("remote_import_size_mismatch");
    const path = remoteImportObjectPath(job, result);
    const staged = await client.rpc("media_remote_import_set_stage", {
      p_job: job.job_id,
      p_lease: job.lease_token,
      p_status: "validating",
      p_object_path: path,
    });
    if (staged.error || staged.data !== true) throw new Error("remote_import_lease_lost");
    await verifiedUpload(client, job, path, result);
    const registered = await client.rpc("media_remote_import_register_asset", {
      p_job: job.job_id,
      p_lease: job.lease_token,
      p_object_path: path,
      p_mime: result.mimeType,
      p_size: result.byteLength,
      p_sha256: result.sha256,
      p_width: result.kind === "image" ? result.width : null,
      p_height: result.kind === "image" ? result.height : null,
    });
    if (registered.error) {
      // A dropped response can make the result ambiguous. Do not retry or call
      // finish until the durable job state can be read in a follow-up claim.
      if (/^[0-9A-Z]{5}$/.test(registered.error.code ?? "")) {
        await finish("rejected", false, "asset_registration_rejected");
        return true;
      }
      throw new Error("remote_import_registration_ambiguous");
    }
    return true;
  } catch (error) {
    if (
      error instanceof Error &&
      ["remote_import_registration_ambiguous", "remote_import_finish_unavailable"].includes(
        error.message,
      )
    )
      throw error;
    const failure = safeFailure(error);
    await finish(failure.rejected ? "rejected" : "failed", failure.retryable, failure.code);
    return true;
  }
}

type CleanupCandidate = {
  job_id: string;
  actor_user_id: string;
  target_kind: ClaimedImport["target_kind"];
  property_id: string | null;
  unit_id: string | null;
  bucket: "property-images" | "cms-media";
  object_path: string;
};

export async function processRemoteImportCleanupCandidates(
  client: RemoteImportWorkerClient,
  limit = 10,
) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 20)
    throw new Error("remote_import_cleanup_limit_invalid");
  const response = await client.rpc("media_remote_import_cleanup_candidates", { p_limit: limit });
  if (response.error) throw new Error("remote_import_cleanup_candidates_unavailable");
  if (!Array.isArray(response.data)) throw new Error("remote_import_cleanup_candidates_invalid");
  let cleared = 0;
  for (const value of response.data) {
    if (!value || typeof value !== "object")
      throw new Error("remote_import_cleanup_candidate_invalid");
    const item = value as Partial<CleanupCandidate>;
    if (
      !uuidPattern.test(item.job_id ?? "") ||
      !uuidPattern.test(item.actor_user_id ?? "") ||
      !(item.bucket === "property-images" || item.bucket === "cms-media") ||
      !["property", "unit", "cms"].includes(item.target_kind ?? "") ||
      (item.target_kind === "property" &&
        (!uuidPattern.test(item.property_id ?? "") ||
          item.unit_id !== null ||
          item.bucket !== "property-images")) ||
      (item.target_kind === "unit" &&
        (!uuidPattern.test(item.property_id ?? "") ||
          !uuidPattern.test(item.unit_id ?? "") ||
          item.bucket !== "property-images")) ||
      (item.target_kind === "cms" &&
        (item.property_id !== null || item.unit_id !== null || item.bucket !== "cms-media")) ||
      typeof item.object_path !== "string" ||
      !validRemoteImportObjectPath(
        item.bucket,
        item.object_path,
        item.job_id ?? "",
        item.target_kind as ClaimedImport["target_kind"],
        item.property_id ?? null,
        item.unit_id ?? null,
        item.actor_user_id ?? "",
      )
    )
      throw new Error("remote_import_cleanup_candidate_invalid");
    const removed = await client.storage.from(item.bucket).remove([item.object_path]);
    if (removed.error) throw new Error("remote_import_cleanup_remove_failed");
    const clear = await client.rpc("media_remote_import_clear_staged_object", {
      p_job: item.job_id,
      p_object_path: item.object_path,
      p_lease: null,
    });
    if (clear.error || clear.data !== true) throw new Error("remote_import_cleanup_clear_failed");
    cleared += 1;
  }
  return cleared;
}

function required(value: string | undefined, name: string) {
  if (!value?.trim()) throw new Error(`remote_import_worker_configuration_missing_${name}`);
  return value.trim();
}

export async function runRemoteMediaImportWorker(env: NodeJS.ProcessEnv = process.env) {
  if (env["REMOTE_MEDIA_IMPORT_WORKER_ENABLED"] !== "true")
    throw new Error("remote_import_worker_disabled");
  if (env["REMOTE_MEDIA_IMPORT_SCHEMA_APPROVED"] !== "true")
    throw new Error("remote_import_schema_not_approved");
  if (env["REMOTE_MEDIA_IMPORT_CREDENTIAL_APPROVED"] !== "true")
    throw new Error("remote_import_credential_not_approved");
  if (!remoteMediaImportEnabled()) throw new Error("remote_import_network_policy_not_approved");
  if (env["REMOTE_MEDIA_IMPORT_EGRESS_POLICY_APPROVED"] !== "true")
    throw new Error("remote_import_egress_policy_not_approved");
  if (
    process.platform !== "linux" ||
    typeof process.getuid !== "function" ||
    process.getuid() === 0
  )
    throw new Error("remote_import_worker_runtime_not_isolated");
  const keyring = configuredRemoteImportKeyring();
  if (!keyring) throw new Error("remote_import_keyring_not_configured");
  const url = required(env["SUPABASE_URL"], "supabase_url");
  const key = required(env["REMOTE_MEDIA_IMPORT_SERVICE_ROLE_KEY"], "service_credential");
  if (
    !isServiceRoleSupabaseKey(key) ||
    key === env["SUPABASE_SERVICE_ROLE_KEY"] ||
    key === env["PROPERTY_MEDIA_SERVICE_ROLE_KEY"]
  )
    throw new Error("remote_import_service_credential_invalid");
  const workerId = env["REMOTE_MEDIA_IMPORT_WORKER_ID"] ?? `remote-media-${randomUUID()}`;
  if (!/^remote-media-[A-Za-z0-9_-]{6,48}$/.test(workerId))
    throw new Error("remote_import_worker_id_invalid");
  const client = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      fetch: (input, init) => {
        const timeout = AbortSignal.timeout(15_000);
        const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
        return fetch(input, { ...init, signal });
      },
    },
  }) as unknown as RemoteImportWorkerClient;
  const hosts = configuredRemoteImportHosts();
  const dependencies: WorkerDependencies = {
    decrypt: (job) =>
      openRemoteImportSource(
        job.job_id,
        [
          job.target_kind,
          job.property_id ?? "",
          job.unit_id ?? "",
          job.cms_key ?? "",
          job.bucket,
        ].join(":"),
        {
          keyId: job.source_key_id,
          iv: Buffer.from(job.source_iv_hex, "hex"),
          ciphertext: Buffer.from(job.source_ciphertext_hex, "hex"),
          authTag: Buffer.from(job.source_auth_tag_hex, "hex"),
        },
        keyring,
      ),
    download: (source) => downloadRemoteMedia(source, hosts),
  };
  const once = env["REMOTE_MEDIA_IMPORT_WORKER_ONCE"] === "true";
  const pollMs = Math.min(
    30_000,
    Math.max(1_000, Number(env["REMOTE_MEDIA_IMPORT_WORKER_POLL_MS"] ?? 5_000)),
  );
  let stopping = false;
  process.once("SIGTERM", () => {
    stopping = true;
  });
  process.once("SIGINT", () => {
    stopping = true;
  });
  while (!stopping) {
    const claimed = await client.rpc("media_remote_import_claim", { p_worker: workerId });
    if (claimed.error) throw new Error("remote_import_claim_unavailable");
    const job = checkedRemoteImportClaim(claimed.data, workerId);
    if (job) await processRemoteImportClaim(client, job, workerId, dependencies);
    await processRemoteImportCleanupCandidates(client);
    if (!job && once) break;
    if (!job && !once) await new Promise((done) => setTimeout(done, pollMs));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runRemoteMediaImportWorker().catch((error: unknown) => {
    const code =
      error instanceof Error && /^[a-z0-9_-]{1,100}$/.test(error.message)
        ? error.message
        : "remote_import_worker_failed";
    console.error(JSON.stringify({ event: "remote_media_import_worker_failed", code }));
    process.exitCode = 1;
  });
}
