import sharp from "sharp";
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  openRemoteImportSource,
  parseRemoteImportKeyring,
  sealRemoteImportSource,
} from "@/lib/remote-media-import-crypto.server";
import {
  configuredRemoteImportHosts,
  downloadRemoteMedia,
  isPublicRemoteAddress,
  parseRemoteMediaUrl,
  pinnedLookupResult,
  resolveRemoteMediaUrl,
  type RemoteAddress,
  type RemoteImportDependencies,
} from "@/lib/remote-media-import.server";

const host = "assets.example.test";
const publicAddress: RemoteAddress = { address: "93.184.216.34", family: 4 };

function dependencies(
  bytes: Uint8Array,
  overrides: Partial<{
    statusCode: number;
    contentEncoding: string | undefined;
    contentLength: string | undefined;
    peerAddress: string | undefined;
    answers: readonly RemoteAddress[];
  }> = {},
) {
  const request = vi.fn(async (_url: URL, _address: RemoteAddress, _signal: AbortSignal) => ({
    statusCode: overrides.statusCode ?? 200,
    contentType: "text/html",
    contentEncoding: overrides.contentEncoding,
    contentLength: overrides.contentLength,
    peerAddress: overrides.peerAddress ?? publicAddress.address,
    body: (async function* () {
      yield bytes;
    })(),
    destroy: vi.fn(),
  }));
  const resolve = vi.fn(async () => overrides.answers ?? [publicAddress]);
  return {
    dependencies: { resolve, request } satisfies RemoteImportDependencies,
    request,
    resolve,
  };
}

async function tinyPng() {
  return sharp({
    create: { width: 2, height: 2, channels: 3, background: { r: 41, g: 109, b: 128 } },
  })
    .png()
    .toBuffer();
}

const mp4 = Uint8Array.from([
  0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0,
]);

describe("remote media import SSRF and byte-validation boundary", () => {
  it("normalizes exact approved hosts and rejects unsafe URL forms", () => {
    const allowlist = configuredRemoteImportHosts("ASSETS.EXAMPLE.TEST");
    expect([...allowlist]).toEqual([host]);
    expect(
      parseRemoteMediaUrl("https://assets.example.test/walkthrough.mp4", allowlist).hostname,
    ).toBe(host);
    for (const url of [
      "http://assets.example.test/image.png",
      "https://user:password@assets.example.test/image.png",
      "https://assets.example.test:8443/image.png",
      "https://assets.example.test./image.png",
      "https://assets.example.test\\@127.0.0.1/image.png",
      "https://other.example.test/image.png",
      "file:///etc/passwd",
    ])
      expect(() => parseRemoteMediaUrl(url, allowlist), url).toThrow();
    expect(configuredRemoteImportHosts("*.example.test").size).toBe(0);
  });

  it("rejects non-public IPv4, IPv6, mapped and mixed public/private DNS results", async () => {
    for (const address of [
      "0.1.2.3",
      "10.0.0.2",
      "100.64.0.1",
      "127.0.0.1",
      "169.254.169.254",
      "172.20.0.1",
      "192.168.1.1",
      "198.18.0.1",
      "224.0.0.1",
      "255.255.255.255",
    ])
      expect(isPublicRemoteAddress(address, 4), address).toBe(false);
    for (const address of [
      "::",
      "::1",
      "::ffff:127.0.0.1",
      "fc00::1",
      "fe80::1",
      "2001:db8::1",
      "2002::1",
      "ff02::1",
    ])
      expect(isPublicRemoteAddress(address, 6), address).toBe(false);
    expect(isPublicRemoteAddress("2606:4700:4700::1111", 6)).toBe(true);

    const injected = dependencies(new Uint8Array([1]), {
      answers: [publicAddress, { address: "127.0.0.1", family: 4 }],
    });
    await expect(
      resolveRemoteMediaUrl(`https://${host}/image.png`, new Set([host]), injected.resolve),
    ).rejects.toThrow(/disallowed network destination/i);
    expect(injected.request).not.toHaveBeenCalled();
  });

  it("returns only the vetted DNS pin in both Node lookup callback modes", () => {
    expect(pinnedLookupResult(host, host, publicAddress, false)).toEqual(publicAddress);
    expect(pinnedLookupResult(host, host, publicAddress, true)).toEqual([publicAddress]);
    expect(() => pinnedLookupResult("other.example.test", host, publicAddress, false)).toThrow(
      /hostname mismatch/i,
    );
  });

  it("pins transport to the vetted DNS answer and sanitizes decoded image bytes", async () => {
    const source = await tinyPng();
    const injected = dependencies(source, { peerAddress: publicAddress.address });
    const result = await downloadRemoteMedia(
      `https://${host}/photo.png?signature=do-not-store`,
      new Set([host]),
      injected.dependencies,
    );
    expect(injected.request).toHaveBeenCalledOnce();
    expect(injected.request.mock.calls[0]?.[1]).toEqual(publicAddress);
    expect(result).toMatchObject({
      kind: "image",
      mimeType: "image/png",
      width: 2,
      height: 2,
      sourceHost: host,
    });
    expect(Object.keys(result)).not.toContain("sourceUrl");
    expect(result.kind === "image" && result.bytes).not.toEqual(source);
    if (result.kind !== "image") throw new Error("Expected sanitized image output.");
    expect((await sharp(result.bytes).metadata()).format).toBe("png");
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("does not follow redirects or accept HTML, compressed, or mismatched peer responses", async () => {
    const source = await tinyPng();
    const redirect = dependencies(source, { statusCode: 302 });
    await expect(
      downloadRemoteMedia(`https://${host}/image`, new Set([host]), redirect.dependencies),
    ).rejects.toThrow(/direct media/i);
    const compressed = dependencies(source, { contentEncoding: "gzip" });
    await expect(
      downloadRemoteMedia(`https://${host}/image`, new Set([host]), compressed.dependencies),
    ).rejects.toThrow(/compressed/i);
    const wrongPeer = dependencies(source, { peerAddress: "10.0.0.1" });
    await expect(
      downloadRemoteMedia(`https://${host}/image`, new Set([host]), wrongPeer.dependencies),
    ).rejects.toThrow(/unverified network/i);
    const html = dependencies(Buffer.from("<!doctype html><html>not media</html>"));
    await expect(
      downloadRemoteMedia(`https://${host}/image`, new Set([host]), html.dependencies),
    ).rejects.toThrow(/not a supported/i);
  });

  it("enforces the streaming byte bound even without Content-Length", async () => {
    const injected = dependencies(new Uint8Array(25 * 1024 * 1024 + 1));
    await expect(
      downloadRemoteMedia(`https://${host}/large.bin`, new Set([host]), injected.dependencies),
    ).rejects.toThrow(/size limit/i);
  });

  it("applies the smaller image limit as soon as the actual signature is known", async () => {
    const oversizedImage = Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      Buffer.alloc(5 * 1024 * 1024),
    ]);
    const injected = dependencies(oversizedImage);
    await expect(
      downloadRemoteMedia(
        `https://${host}/misleading-video.mp4`,
        new Set([host]),
        injected.dependencies,
      ),
    ).rejects.toThrow(/size limit/i);
  });

  it("returns video only as private input requiring the existing inspection worker", async () => {
    const injected = dependencies(mp4);
    const result = await downloadRemoteMedia(
      `https://${host}/video`,
      new Set([host]),
      injected.dependencies,
    );
    expect(result).toMatchObject({
      kind: "video",
      mimeType: "video/mp4",
      inspectionRequired: true,
    });
  });

  it("does not begin DNS or transport work after cancellation", async () => {
    const injected = dependencies(mp4);
    const controller = new AbortController();
    controller.abort();
    await expect(
      downloadRemoteMedia(
        `https://${host}/video`,
        new Set([host]),
        injected.dependencies,
        controller.signal,
      ),
    ).rejects.toThrow(/cancelled or timed out/i);
    expect(injected.resolve).not.toHaveBeenCalled();
    expect(injected.request).not.toHaveBeenCalled();
  });
});

describe("remote media import source encryption", () => {
  const encoded = Buffer.alloc(32, 0x37).toString("base64url");
  const keyring = parseRemoteImportKeyring({
    activeKeyId: "test-key-1",
    keysJson: JSON.stringify({ "test-key-1": encoded }),
    fingerprintKey: Buffer.alloc(32, 0x52).toString("base64url"),
  });

  it("encrypts URL credentials and query values with job and scope-bound authenticated encryption", () => {
    if (!keyring) throw new Error("Synthetic keyring did not parse.");
    const jobId = randomUUID();
    const secretUrl = "https://assets.example.test/a.png?signature=synthetic-secret";
    const sealed = sealRemoteImportSource(jobId, "property:synthetic-id", secretUrl, keyring);
    expect(sealed.ciphertext.includes(Buffer.from("synthetic-secret"))).toBe(false);
    expect(openRemoteImportSource(jobId, "property:synthetic-id", sealed, keyring)).toBe(secretUrl);
    expect(() => openRemoteImportSource(jobId, "unit:other-scope", sealed, keyring)).toThrow(
      /could not be opened/i,
    );
    expect(() =>
      openRemoteImportSource(randomUUID(), "property:synthetic-id", sealed, keyring),
    ).toThrow(/could not be opened/i);
    const tampered = { ...sealed, authTag: Buffer.from(sealed.authTag).fill(0) };
    expect(() => openRemoteImportSource(jobId, "property:synthetic-id", tampered, keyring)).toThrow(
      /could not be opened/i,
    );
    expect(sealed.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  });

  it("fails closed for malformed keyrings and unknown key versions", () => {
    expect(
      parseRemoteImportKeyring({ activeKeyId: "bad", keysJson: "{}", fingerprintKey: encoded }),
    ).toBeNull();
    expect(
      parseRemoteImportKeyring({
        activeKeyId: "test-key-1",
        keysJson: JSON.stringify({ "test-key-1": "short" }),
        fingerprintKey: encoded,
      }),
    ).toBeNull();
    if (!keyring) throw new Error("Synthetic keyring did not parse.");
    const sealed = sealRemoteImportSource(
      randomUUID(),
      "cms",
      "https://assets.example.test/a.png",
      keyring,
    );
    expect(() =>
      openRemoteImportSource(randomUUID(), "cms", { ...sealed, keyId: "retired-key" }, keyring),
    ).toThrow();
  });
});
