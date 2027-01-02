import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

const keyIdPattern = /^[A-Za-z0-9_-]{1,40}$/;

export type SealedRemoteSource = {
  keyId: string;
  iv: Buffer;
  ciphertext: Buffer;
  authTag: Buffer;
  fingerprint: string;
};

type Keyring = { activeKeyId: string; keys: ReadonlyMap<string, Buffer>; fingerprintKey: Buffer };

function decodeKey(value: unknown) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) return null;
  const key = Buffer.from(value, "base64url");
  return key.length === 32 ? key : null;
}

export function parseRemoteImportKeyring(input: {
  activeKeyId: string | undefined;
  keysJson: string | undefined;
  fingerprintKey: string | undefined;
}): Keyring | null {
  const activeKeyId = input.activeKeyId?.trim() ?? "";
  if (!keyIdPattern.test(activeKeyId) || !input.keysJson || !input.fingerprintKey) return null;
  let entries: unknown;
  try {
    entries = JSON.parse(input.keysJson);
  } catch {
    return null;
  }
  if (typeof entries !== "object" || entries === null || Array.isArray(entries)) return null;
  const keys = new Map<string, Buffer>();
  for (const [id, encoded] of Object.entries(entries)) {
    const key = decodeKey(encoded);
    if (!keyIdPattern.test(id) || !key || keys.has(id)) return null;
    keys.set(id, key);
  }
  const fingerprintKey = decodeKey(input.fingerprintKey);
  if (!fingerprintKey || !keys.has(activeKeyId)) return null;
  return { activeKeyId, keys, fingerprintKey };
}

export function configuredRemoteImportKeyring() {
  return parseRemoteImportKeyring({
    activeKeyId: process.env["REMOTE_MEDIA_IMPORT_ACTIVE_KEY_ID"],
    keysJson: process.env["REMOTE_MEDIA_IMPORT_KEYS_JSON"],
    fingerprintKey: process.env["REMOTE_MEDIA_IMPORT_FINGERPRINT_KEY"],
  });
}

function associatedData(jobId: string, scope: string) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(jobId))
    throw new Error("Remote media import identity is invalid.");
  if (
    scope.length < 3 ||
    scope.length > 512 ||
    [...scope].some((character) => {
      const code = character.charCodeAt(0);
      return code <= 0x1f || code === 0x7f;
    })
  )
    throw new Error("Remote media import scope is invalid.");
  return Buffer.from(`my-urban-staycation:remote-media-import:v1:${jobId}:${scope}`, "utf8");
}

function fingerprint(key: Buffer, scope: string, sourceUrl: string) {
  return createHmac("sha256", key).update(scope).update("\0").update(sourceUrl).digest("hex");
}

export function sealRemoteImportSource(
  jobId: string,
  scope: string,
  sourceUrl: string,
  keyring: Keyring | null = configuredRemoteImportKeyring(),
): SealedRemoteSource {
  if (!keyring) throw new Error("Remote media import encryption is not configured.");
  const key = keyring.keys.get(keyring.activeKeyId);
  if (!key) throw new Error("Remote media import encryption is not configured.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(associatedData(jobId, scope));
  const ciphertext = Buffer.concat([cipher.update(sourceUrl, "utf8"), cipher.final()]);
  return {
    keyId: keyring.activeKeyId,
    iv,
    ciphertext,
    authTag: cipher.getAuthTag(),
    fingerprint: fingerprint(keyring.fingerprintKey, scope, sourceUrl),
  };
}

export function openRemoteImportSource(
  jobId: string,
  scope: string,
  sourceUrl: { keyId: string; iv: Uint8Array; ciphertext: Uint8Array; authTag: Uint8Array },
  keyring: Keyring | null = configuredRemoteImportKeyring(),
) {
  const key = keyring?.keys.get(sourceUrl.keyId);
  if (!key || sourceUrl.iv.byteLength !== 12 || sourceUrl.authTag.byteLength !== 16)
    throw new Error("Remote media import source could not be opened.");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sourceUrl.iv));
    decipher.setAAD(associatedData(jobId, scope));
    decipher.setAuthTag(Buffer.from(sourceUrl.authTag));
    return Buffer.concat([
      decipher.update(Buffer.from(sourceUrl.ciphertext)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Error("Remote media import source could not be opened.");
  }
}
