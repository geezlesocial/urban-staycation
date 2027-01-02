import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { limitActions } from "./policy.server";
import { requireStaff, type Caller } from "./access.server";
import { isServiceRoleSupabaseKey } from "./supabase-key";
import {
  configuredRemoteImportHosts,
  parseRemoteMediaUrl,
  remoteMediaImportEnabled,
} from "./remote-media-import.server";
import {
  configuredRemoteImportKeyring,
  sealRemoteImportSource,
} from "./remote-media-import-crypto.server";

const cmsKeyPattern = /^cms:v1:(page|post|category):[a-z0-9]+(?:-[a-z0-9]+)*$/;
const cmsTitle = z.string().trim().min(1).max(180);
const requestSchema = z.object({
  idempotencyKey: z.uuid(),
  targetKind: z.enum(["property", "unit", "cms"]),
  propertyId: z.uuid().nullable().optional(),
  unitId: z.uuid().nullable().optional(),
  cmsKey: z.string().trim().max(180).nullable().optional(),
  sourceUrl: z.string().min(8).max(4096),
  permissionConfirmed: z.literal(true),
  title: cmsTitle,
  altText: z.string().trim().min(1).max(120),
  caption: z.string().trim().max(2000).default(""),
  category: z.enum([
    "general",
    "property",
    "interior",
    "amenity",
    "brand",
    "destination",
    "offer",
    "editorial",
  ]),
  tags: z.array(z.string().trim().min(1).max(32)).max(20).default([]),
});

type RemoteJobClient = {
  rpc(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{
    data: unknown;
    error: { code?: string; message?: string } | null;
  }>;
};

function remoteImportConfiguration() {
  const problems: string[] = [];
  if (!remoteMediaImportEnabled()) problems.push("network_policy_or_import_gate_closed");
  if (process.env["REMOTE_MEDIA_IMPORT_EGRESS_POLICY_APPROVED"] !== "true")
    problems.push("worker_egress_policy_not_approved");
  if (process.env["REMOTE_MEDIA_IMPORT_SCHEMA_APPROVED"] !== "true")
    problems.push("managed_schema_not_approved");
  if (process.env["REMOTE_MEDIA_IMPORT_WORKER_ENABLED"] !== "true")
    problems.push("worker_disabled");
  if (process.env["REMOTE_MEDIA_IMPORT_CREDENTIAL_APPROVED"] !== "true")
    problems.push("worker_credential_not_approved");
  if (!configuredRemoteImportKeyring()) problems.push("encryption_keyring_not_configured");
  const key = process.env["REMOTE_MEDIA_IMPORT_SERVICE_ROLE_KEY"];
  if (!isServiceRoleSupabaseKey(key)) problems.push("dedicated_worker_credential_missing");
  if (
    key &&
    (key === process.env["SUPABASE_SERVICE_ROLE_KEY"] ||
      key === process.env["PROPERTY_MEDIA_SERVICE_ROLE_KEY"])
  )
    problems.push("dedicated_worker_credential_required");
  return { enabled: problems.length === 0, problems };
}

function remoteJobClient(): RemoteJobClient {
  const config = remoteImportConfiguration();
  const url = process.env["SUPABASE_URL"];
  const key = process.env["REMOTE_MEDIA_IMPORT_SERVICE_ROLE_KEY"];
  if (!config.enabled || !url || !key)
    throw new Error(
      "Remote media imports are unavailable until their security and managed-schema gates are approved.",
    );
  return createClient<Database>(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      fetch: (input, init) => {
        const timeout = AbortSignal.timeout(15_000);
        const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
        return fetch(input, { ...init, signal });
      },
    },
  }) as unknown as RemoteJobClient;
}

export async function getRemoteMediaImportControlState(caller: Caller) {
  await requireStaff(caller, "media");
  const config = remoteImportConfiguration();
  return {
    enabled: config.enabled,
    reason: config.enabled ? null : ("security_gates_closed" as const),
  };
}

export async function requestRemoteMediaImport(caller: Caller, input: unknown) {
  const request = requestSchema.parse(input);
  const section =
    request.targetKind === "cms"
      ? request.cmsKey === "media-library"
        ? "media"
        : "content"
      : "properties";
  await requireStaff(caller, section);
  limitActions("mutation", caller.userId, 10, "remote-media-import");
  const config = remoteImportConfiguration();
  if (!config.enabled)
    throw new Error(
      "Remote media imports are unavailable until their security and managed-schema gates are approved.",
    );

  const propertyId = request.propertyId ?? null;
  const unitId = request.unitId ?? null;
  const cmsKey = request.cmsKey ?? null;
  if (
    (request.targetKind === "property" && (!propertyId || unitId || cmsKey)) ||
    (request.targetKind === "unit" && (!propertyId || !unitId || cmsKey)) ||
    (request.targetKind === "cms" &&
      (propertyId ||
        unitId ||
        !cmsKey ||
        (cmsKey !== "media-library" && !cmsKeyPattern.test(cmsKey))))
  )
    throw new Error("Choose a supported media destination.");

  const hosts = configuredRemoteImportHosts();
  const source = parseRemoteMediaUrl(request.sourceUrl, hosts);
  const bucket = request.targetKind === "cms" ? "cms-media" : "property-images";
  const jobId = randomUUID();
  const scope = [request.targetKind, propertyId ?? "", unitId ?? "", cmsKey ?? "", bucket].join(
    ":",
  );
  const sealed = sealRemoteImportSource(jobId, scope, source.toString());
  const { data, error } = await remoteJobClient().rpc("media_remote_import_create", {
    p_job: jobId,
    p_actor: caller.userId,
    p_target_kind: request.targetKind,
    p_property: propertyId,
    p_unit: unitId,
    p_cms_key: cmsKey,
    p_bucket: bucket,
    p_source_host: source.hostname,
    p_ciphertext_hex: sealed.ciphertext.toString("hex"),
    p_iv_hex: sealed.iv.toString("hex"),
    p_auth_tag_hex: sealed.authTag.toString("hex"),
    p_key_id: sealed.keyId,
    p_fingerprint: sealed.fingerprint,
    p_idempotency_key: request.idempotencyKey,
    p_permission_confirmed: request.permissionConfirmed,
    p_title: request.title,
    p_alt: request.altText,
    p_caption: request.caption,
    p_category: request.category,
    p_tags: request.tags,
  });
  if (error || typeof data !== "string")
    throw new Error("The remote media request could not be queued.");
  return { id: data, status: "queued" as const };
}

export async function listRemoteMediaImports(caller: Caller) {
  await requireStaff(caller, "media");
  const config = remoteImportConfiguration();
  if (!config.enabled) return { enabled: false as const, items: [] };
  const { data, error } = await remoteJobClient().rpc("media_remote_import_list", {
    p_actor: caller.userId,
    p_limit: 50,
  });
  if (error || !Array.isArray(data))
    throw new Error("Remote media import history could not be verified.");
  return { enabled: true as const, items: data };
}

export async function cancelRemoteMediaImport(caller: Caller, jobId: string) {
  await requireStaff(caller, "media");
  limitActions("mutation", caller.userId, 20, "remote-media-import-cancel");
  const { data, error } = await remoteJobClient().rpc("media_remote_import_cancel", {
    p_job: jobId,
    p_actor: caller.userId,
  });
  if (error || typeof data !== "string")
    throw new Error("The remote media import could not be cancelled.");
  return { status: data };
}

export async function retryRemoteMediaImport(caller: Caller, jobId: string) {
  await requireStaff(caller, "media");
  limitActions("mutation", caller.userId, 10, "remote-media-import-retry");
  const { data, error } = await remoteJobClient().rpc("media_remote_import_retry", {
    p_job: jobId,
    p_actor: caller.userId,
  });
  if (error || typeof data !== "boolean")
    throw new Error("The remote media import could not be retried.");
  return { accepted: data };
}
