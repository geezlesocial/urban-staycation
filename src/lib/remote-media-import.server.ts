import { createHash } from "node:crypto";
import { promises as dnsPromises } from "node:dns";
import { isIP } from "node:net";
import { request as httpsRequest } from "node:https";
import sharp from "sharp";
import {
  videoContainerSignatureMatches,
  videoUploadMaxBytes,
  type VideoUploadMimeType,
} from "./video-media-policy";

const maxSourceBytes = videoUploadMaxBytes;
const maxImageSourceBytes = 5 * 1024 * 1024;
const maxImagePixels = 25_000_000;
const maxImageDimension = 8192;
const maximumDnsAnswers = 16;
const requestTimeoutMs = 45_000;
const dnsTimeoutMs = 5_000;
const maximumActiveImports = 2;

export type RemoteAddress = { address: string; family: 4 | 6 };
export type RemoteImportScope = "property" | "unit" | "cms";

export type RemoteMediaResult =
  | {
      kind: "image";
      mimeType: "image/jpeg" | "image/png" | "image/webp";
      bytes: Buffer;
      byteLength: number;
      width: number;
      height: number;
      sha256: string;
      sourceHost: string;
    }
  | {
      kind: "video";
      mimeType: VideoUploadMimeType;
      bytes: Buffer;
      byteLength: number;
      sha256: string;
      sourceHost: string;
      inspectionRequired: true;
    };

type RemoteResponse = {
  statusCode: number;
  contentType: string | undefined;
  contentEncoding: string | undefined;
  contentLength: string | undefined;
  peerAddress: string | undefined;
  body: AsyncIterable<Uint8Array>;
  destroy: () => void;
};

type RemoteTransport = (
  url: URL,
  address: RemoteAddress,
  signal: AbortSignal,
) => Promise<RemoteResponse>;

export type RemoteImportDependencies = {
  resolve: (hostname: string) => Promise<readonly RemoteAddress[]>;
  request: RemoteTransport;
};

let activeImports = 0;

function inRange(value: bigint, network: bigint, prefix: number, bits: number) {
  const shift = BigInt(bits - prefix);
  return value >> shift === network >> shift;
}

function ipv4Number(address: string) {
  const octets = address.split(".").map(Number);
  if (
    octets.length !== 4 ||
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  )
    return null;
  return octets.reduce((value, octet) => (value << 8n) | BigInt(octet), 0n);
}

function ipv4Prefix(network: string, prefix: number) {
  const value = ipv4Number(network);
  if (value === null) throw new Error("Invalid internal IPv4 policy.");
  return { network: value, prefix };
}

const blockedIpv4 = [
  ipv4Prefix("0.0.0.0", 8),
  ipv4Prefix("10.0.0.0", 8),
  ipv4Prefix("100.64.0.0", 10),
  ipv4Prefix("127.0.0.0", 8),
  ipv4Prefix("169.254.0.0", 16),
  ipv4Prefix("172.16.0.0", 12),
  ipv4Prefix("192.0.0.0", 24),
  ipv4Prefix("192.0.2.0", 24),
  ipv4Prefix("192.88.99.0", 24),
  ipv4Prefix("192.168.0.0", 16),
  ipv4Prefix("198.18.0.0", 15),
  ipv4Prefix("198.51.100.0", 24),
  ipv4Prefix("203.0.113.0", 24),
  ipv4Prefix("224.0.0.0", 4),
  ipv4Prefix("240.0.0.0", 4),
] as const;

function ipv6Number(address: string) {
  if (address.includes("%") || address.includes(".")) return null;
  const halves = address.toLowerCase().split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null;
  const words = [...left, ...Array.from({ length: missing }, () => "0"), ...right];
  if (words.length !== 8 || words.some((word) => !/^[0-9a-f]{1,4}$/.test(word))) return null;
  return words.reduce((value, word) => (value << 16n) | BigInt(`0x${word}`), 0n);
}

/** Conservative destination rule: only globally routable unicast addresses pass. */
export function isPublicRemoteAddress(address: string, family: number) {
  if (family === 4 || isIP(address) === 4) {
    if (isIP(address) !== 4) return false;
    const value = ipv4Number(address);
    return (
      value !== null &&
      blockedIpv4.every(({ network, prefix }) => !inRange(value, network, prefix, 32))
    );
  }
  if (family !== 6 || isIP(address) !== 6) return false;
  const value = ipv6Number(address);
  if (value === null || !inRange(value, 0x20000000000000000000000000000000n, 3, 128)) return false;
  // Exclude protocol-assignment, 6to4 and documentation blocks inside 2000::/3.
  return ![
    { network: 0x20010000000000000000000000000000n, prefix: 23 },
    { network: 0x20010db8000000000000000000000000n, prefix: 32 },
    { network: 0x20020000000000000000000000000000n, prefix: 16 },
    { network: 0x3fff0000000000000000000000000000n, prefix: 20 },
  ].some(({ network, prefix }) => inRange(value, network, prefix, 128));
}

export function pinnedLookupResult(
  requestedHostname: string,
  expectedHostname: string,
  address: RemoteAddress,
  all: boolean,
) {
  if (requestedHostname.toLowerCase() !== expectedHostname.toLowerCase())
    throw new Error("Pinned hostname mismatch.");
  return all ? [{ address: address.address, family: address.family }] : address;
}

function normalizeAllowedHost(host: string) {
  const value = host.trim().toLowerCase();
  if (
    !value ||
    value.length > 253 ||
    value.endsWith(".") ||
    value.includes("*") ||
    /[^a-z0-9.-]/.test(value) ||
    isIP(value) !== 0 ||
    value
      .split(".")
      .some(
        (label) => !label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label),
      )
  )
    throw new Error("Remote media import host policy is invalid.");
  return value;
}

export function configuredRemoteImportHosts(
  raw = process.env["REMOTE_MEDIA_IMPORT_ALLOWED_HOSTS"] ?? "",
) {
  const entries = raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (entries.length === 0 || entries.length > 100) return new Set<string>();
  try {
    const normalized = entries.map(normalizeAllowedHost);
    if (new Set(normalized).size !== normalized.length) return new Set<string>();
    return new Set(normalized);
  } catch {
    return new Set<string>();
  }
}

export function remoteMediaImportEnabled() {
  return (
    process.env["REMOTE_MEDIA_IMPORT_ENABLED"] === "true" &&
    configuredRemoteImportHosts().size > 0 &&
    process.env["REMOTE_MEDIA_IMPORT_NETWORK_POLICY_APPROVED"] === "true"
  );
}

export function parseRemoteMediaUrl(raw: string, allowlist: ReadonlySet<string>) {
  if (
    raw.length < 8 ||
    raw.length > 4096 ||
    [...raw].some((character) => {
      const code = character.charCodeAt(0);
      return code <= 0x20 || code === 0x7f || character === "\\";
    }) ||
    !allowlist.size
  )
    throw new Error("This remote media URL is not allowed.");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Enter a valid approved HTTPS media URL.");
  }
  const hostname = url.hostname.toLowerCase();
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    (url.port !== "" && url.port !== "443") ||
    url.hostname.endsWith(".") ||
    isIP(hostname) !== 0 ||
    !allowlist.has(hostname) ||
    hostname !== normalizeAllowedHost(hostname)
  )
    throw new Error("This remote media URL is outside the approved destination policy.");
  return url;
}

export async function resolveRemoteMediaUrl(
  raw: string,
  allowlist: ReadonlySet<string>,
  resolver: RemoteImportDependencies["resolve"],
) {
  const url = parseRemoteMediaUrl(raw, allowlist);
  let answers: readonly RemoteAddress[];
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    answers = await Promise.race([
      resolver(url.hostname),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error("Remote media DNS lookup timed out.")),
          dnsTimeoutMs,
        );
        timeout.unref?.();
      }),
    ]);
  } catch {
    throw new Error("The approved media host could not be resolved.");
  } finally {
    if (timeout) clearTimeout(timeout);
  }
  if (
    answers.length === 0 ||
    answers.length > maximumDnsAnswers ||
    answers.some((answer) => !isPublicRemoteAddress(answer.address, answer.family))
  )
    throw new Error("The approved media host resolved to a disallowed network destination.");
  const target = answers[0];
  if (!target) throw new Error("The approved media host has no usable destination.");
  return { url, address: target };
}

function normalizedPeerAddress(address: string) {
  const mapped = address.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  return mapped?.[1] ?? address.toLowerCase();
}

function requestPinned(
  url: URL,
  address: RemoteAddress,
  signal: AbortSignal,
): Promise<RemoteResponse> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("Remote media download was cancelled or timed out."));
      return;
    }
    const request = httpsRequest(
      url,
      {
        method: "GET",
        agent: false,
        servername: url.hostname,
        rejectUnauthorized: true,
        signal,
        headers: {
          accept: "image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm",
          "accept-encoding": "identity",
          "user-agent": "MyUrbanStaycation-MediaImport/1.0",
        },
        lookup: (hostname, options, callback) => {
          // Node can ask custom DNS lookups for all records. Return only the
          // previously vetted destination, regardless of the requested shape.
          let answer: ReturnType<typeof pinnedLookupResult>;
          try {
            answer = pinnedLookupResult(
              hostname,
              url.hostname,
              address,
              Boolean(options && typeof options === "object" && "all" in options && options.all),
            );
          } catch {
            const error = Object.assign(new Error("Pinned hostname mismatch."), {
              code: "EAI_FAIL",
            });
            if (options && typeof options === "object" && "all" in options && options.all)
              callback(error, []);
            else callback(error, "", 0);
            return;
          }
          if (Array.isArray(answer)) callback(null, answer);
          else callback(null, answer.address, answer.family);
        },
      },
      (response) => {
        const peerAddress = response.socket.remoteAddress;
        if (
          !peerAddress ||
          normalizedPeerAddress(peerAddress) !== normalizedPeerAddress(address.address)
        ) {
          response.destroy();
          reject(new Error("The media server connected to an unverified network address."));
          return;
        }
        resolve({
          statusCode: response.statusCode ?? 0,
          contentType: response.headers["content-type"],
          contentEncoding: response.headers["content-encoding"],
          contentLength: response.headers["content-length"],
          peerAddress,
          body: response,
          destroy: () => response.destroy(),
        });
      },
    );
    request.setTimeout(15_000, () =>
      request.destroy(new Error("Remote media connection timed out.")),
    );
    request.once("error", reject);
    request.end();
  });
}

async function acquireImportSlot() {
  if (activeImports >= maximumActiveImports)
    throw new Error("Remote media imports are busy. Try again later.");
  activeImports += 1;
}

function releaseImportSlot() {
  activeImports -= 1;
}

const productionDependencies: RemoteImportDependencies = {
  resolve: async (hostname) => {
    const addresses = await dnsPromises.lookup(hostname, { all: true, verbatim: true });
    return addresses.map((item) => ({ address: item.address, family: item.family as 4 | 6 }));
  },
  request: requestPinned,
};

async function collectBody(response: RemoteResponse, maximumBytes: number, signal: AbortSignal) {
  const declaredSize = response.contentLength;
  if (
    declaredSize !== undefined &&
    (!/^\d+$/.test(declaredSize) || Number(declaredSize) > maximumBytes)
  ) {
    response.destroy();
    throw new Error("The remote media exceeds its supported size limit.");
  }
  const chunks: Buffer[] = [];
  let prefix = Buffer.alloc(0);
  let detectedMaximum: number | null = null;
  let total = 0;
  try {
    for await (const part of response.body) {
      if (signal.aborted) throw new Error("Remote media download was cancelled or timed out.");
      const bytes = Buffer.from(part);
      total += bytes.length;
      if (total > maximumBytes)
        throw new Error("The remote media exceeds its supported size limit.");
      if (detectedMaximum === null && prefix.length < 16 * 1024) {
        prefix = Buffer.concat([prefix, bytes.subarray(0, 16 * 1024 - prefix.length)]);
        if (imageMimeFromSignature(prefix)) detectedMaximum = maxImageSourceBytes;
        else if (videoMimeFromSignature(prefix)) detectedMaximum = maxSourceBytes;
        else {
          const mayBeWebm =
            prefix.length >= 4 &&
            prefix[0] === 0x1a &&
            prefix[1] === 0x45 &&
            prefix[2] === 0xdf &&
            prefix[3] === 0xa3;
          if (!mayBeWebm && prefix.length >= 16)
            throw new Error("The remote response is not a supported media file.");
          if (mayBeWebm && prefix.length >= 16 * 1024)
            throw new Error("The remote response is not a supported media file.");
        }
      }
      if (detectedMaximum !== null && total > detectedMaximum)
        throw new Error("The remote media exceeds its supported size limit.");
      chunks.push(bytes);
    }
  } catch (error) {
    response.destroy();
    throw error;
  }
  if (total === 0) throw new Error("The remote media response was empty.");
  return Buffer.concat(chunks, total);
}

function imageMimeFromSignature(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg" as const;
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value))
    return "image/png" as const;
  if (
    Buffer.from(bytes.subarray(0, 4)).toString("ascii") === "RIFF" &&
    Buffer.from(bytes.subarray(8, 12)).toString("ascii") === "WEBP"
  )
    return "image/webp" as const;
  return null;
}

function videoMimeFromSignature(bytes: Uint8Array): VideoUploadMimeType | null {
  if (videoContainerSignatureMatches(bytes, "video/webm")) return "video/webm";
  if (videoContainerSignatureMatches(bytes, "video/quicktime")) return "video/quicktime";
  if (videoContainerSignatureMatches(bytes, "video/mp4")) return "video/mp4";
  return null;
}

async function validateAndSanitize(bytes: Buffer, sourceHost: string): Promise<RemoteMediaResult> {
  const imageMimeType = imageMimeFromSignature(bytes);
  if (imageMimeType) {
    if (bytes.length > maxImageSourceBytes)
      throw new Error("Remote images must be no larger than 5 MiB before processing.");
    const decoder = sharp(bytes, { failOn: "warning", limitInputPixels: maxImagePixels });
    const metadata = await decoder.metadata();
    const expectedFormat = imageMimeType === "image/jpeg" ? "jpeg" : imageMimeType.slice(6);
    const width = metadata.width ?? 0;
    const height = metadata.height ?? 0;
    if (
      metadata.format !== expectedFormat ||
      width < 1 ||
      height < 1 ||
      width > maxImageDimension ||
      height > maxImageDimension ||
      width * height > maxImagePixels ||
      (metadata.pages ?? 1) !== 1
    )
      throw new Error("The remote image is malformed, animated, or exceeds image limits.");
    let output: Buffer;
    if (imageMimeType === "image/jpeg")
      output = await sharp(bytes, { failOn: "warning", limitInputPixels: maxImagePixels })
        .rotate()
        .jpeg({ quality: 88, mozjpeg: true })
        .toBuffer();
    else if (imageMimeType === "image/png")
      output = await sharp(bytes, { failOn: "warning", limitInputPixels: maxImagePixels })
        .rotate()
        .png({ compressionLevel: 9 })
        .toBuffer();
    else
      output = await sharp(bytes, { failOn: "warning", limitInputPixels: maxImagePixels })
        .rotate()
        .webp({ quality: 88, effort: 4 })
        .toBuffer();
    if (output.length === 0 || output.length > maxImageSourceBytes)
      throw new Error("The safely processed remote image exceeds the 5 MiB limit.");
    const finalMetadata = await sharp(output, {
      failOn: "warning",
      limitInputPixels: maxImagePixels,
    }).metadata();
    const finalWidth = finalMetadata.width ?? 0;
    const finalHeight = finalMetadata.height ?? 0;
    if (finalWidth < 1 || finalHeight < 1 || finalWidth * finalHeight > maxImagePixels)
      throw new Error("The processed remote image dimensions are invalid.");
    return {
      kind: "image",
      mimeType: imageMimeType,
      bytes: output,
      byteLength: output.length,
      width: finalWidth,
      height: finalHeight,
      sha256: createHash("sha256").update(output).digest("hex"),
      sourceHost,
    };
  }
  const videoMimeType = videoMimeFromSignature(bytes);
  if (!videoMimeType)
    throw new Error(
      "The remote response is not a supported JPEG, PNG, WebP, MP4, MOV, or WebM file.",
    );
  return {
    kind: "video",
    mimeType: videoMimeType,
    bytes,
    byteLength: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    sourceHost,
    inspectionRequired: true,
  };
}

export async function downloadRemoteMedia(
  rawUrl: string,
  allowedHosts: ReadonlySet<string>,
  dependencies: RemoteImportDependencies = productionDependencies,
  signal: AbortSignal = AbortSignal.timeout(requestTimeoutMs),
): Promise<RemoteMediaResult> {
  await acquireImportSlot();
  try {
    if (signal.aborted) throw new Error("Remote media download was cancelled or timed out.");
    const { url, address } = await resolveRemoteMediaUrl(
      rawUrl,
      allowedHosts,
      dependencies.resolve,
    );
    let response: RemoteResponse;
    try {
      response = await dependencies.request(url, address, signal);
    } catch {
      throw new Error("The approved media host could not be reached safely.");
    }
    if (
      response.peerAddress &&
      normalizedPeerAddress(response.peerAddress) !== normalizedPeerAddress(address.address)
    ) {
      response.destroy();
      throw new Error("The media server connected to an unverified network address.");
    }
    if (response.statusCode !== 200) {
      response.destroy();
      throw new Error("The remote host did not return a direct media file.");
    }
    if (response.contentEncoding && response.contentEncoding.toLowerCase() !== "identity") {
      response.destroy();
      throw new Error("Compressed or transformed remote responses are not accepted.");
    }
    const bytes = await collectBody(response, maxSourceBytes, signal);
    return await validateAndSanitize(bytes, url.hostname);
  } finally {
    releaseImportSlot();
  }
}
