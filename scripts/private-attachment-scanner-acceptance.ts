import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { ClamAvPrivateAttachmentScanner } from "../src/lib/private-attachment-scanner.server";

const scanner = new ClamAvPrivateAttachmentScanner();
const image = await sharp(Buffer.from([40, 120, 210, 255]), {
  raw: { width: 1, height: 1, channels: 4 },
})
  .png()
  .toBuffer();
const clean = await scanner.inspect({
  bytes: image,
  mimeType: "image/png",
  sha256Hex: createHash("sha256").update(image).digest("hex"),
});
assert.equal(clean.verdict, "clean");
assert.equal(clean.engineVersion, "1.5.5");
assert.match(clean.signatureDatabaseVersion, /daily-\d+/u);
assert(Number.isFinite(Date.parse(clean.signatureDatabaseUpdatedAt)));

// The industry-standard EICAR harmless test fixture is assembled in memory;
// no executable or malware sample is downloaded, stored, or committed.
const eicar = Buffer.from(
  ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-", "STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"].join(""),
  "ascii",
);
const detected = await scanner.inspect({
  bytes: eicar,
  mimeType: "application/pdf",
  sha256Hex: createHash("sha256").update(eicar).digest("hex"),
});
assert.equal(
  detected.verdict,
  "malicious",
  "ClamAV must reject the standard harmless EICAR test fixture.",
);

await assert.rejects(
  scanner.inspect({ bytes: image, mimeType: "image/png", sha256Hex: "0".repeat(64) }),
  /stored_integrity_mismatch/u,
);
const staleScanner = new ClamAvPrivateAttachmentScanner({
  now: () => Date.now() + 7 * 24 * 60 * 60 * 1000,
});
await assert.rejects(
  staleScanner.inspect({
    bytes: image,
    mimeType: "image/png",
    sha256Hex: createHash("sha256").update(image).digest("hex"),
  }),
  /signature_database_stale/u,
);
const timeoutScanner = new ClamAvPrivateAttachmentScanner({ timeoutMs: 1 });
await assert.rejects(
  timeoutScanner.inspect({
    bytes: image,
    mimeType: "image/png",
    sha256Hex: createHash("sha256").update(image).digest("hex"),
  }),
  /scanner_timeout/u,
);
console.log(
  "PASS actual ClamAV 1.5.5: synthetic image clean, EICAR detected, digest mismatch denied, stale signatures and scan timeout fail closed.",
);
