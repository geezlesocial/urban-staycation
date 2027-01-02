import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { ClamAvPrivateAttachmentScanner } from "../src/lib/private-attachment-scanner.server";

const scanner = new ClamAvPrivateAttachmentScanner({
  onStage: (stage) => console.log(`ClamAV acceptance checkpoint: ${stage}.`),
});
const image = await sharp(Buffer.from([40, 120, 210, 255]), {
  raw: { width: 1, height: 1, channels: 4 },
})
  .png()
  .toBuffer();
console.log("ClamAV acceptance: starting clean synthetic image inspection.");
const clean = await scanner.inspect({
  bytes: image,
  mimeType: "image/png",
  sha256Hex: createHash("sha256").update(image).digest("hex"),
});
console.log("ClamAV acceptance: clean synthetic image inspection passed.");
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
console.log("ClamAV acceptance: starting harmless EICAR detection inspection.");
const detected = await scanner.inspect({
  bytes: eicar,
  mimeType: "application/pdf",
  sha256Hex: createHash("sha256").update(eicar).digest("hex"),
});
console.log("ClamAV acceptance: harmless EICAR fixture was inspected.");
assert.equal(
  detected.verdict,
  "malicious",
  "ClamAV must reject the standard harmless EICAR test fixture.",
);

console.log("ClamAV acceptance: verifying stored digest mismatch rejection.");
await assert.rejects(
  scanner.inspect({ bytes: image, mimeType: "image/png", sha256Hex: "0".repeat(64) }),
  /stored_integrity_mismatch/u,
);
console.log("ClamAV acceptance: stored digest mismatch rejected.");
const staleScanner = new ClamAvPrivateAttachmentScanner({
  now: () => Date.now() + 7 * 24 * 60 * 60 * 1000,
});
console.log("ClamAV acceptance: verifying stale signature rejection.");
await assert.rejects(
  staleScanner.inspect({
    bytes: image,
    mimeType: "image/png",
    sha256Hex: createHash("sha256").update(image).digest("hex"),
  }),
  /signature_database_stale/u,
);
console.log("ClamAV acceptance: stale signatures rejected.");
// Keep enough time for Bubblewrap to start the scan before the deadline. A
// one-millisecond limit races sandbox startup and can exercise process-launch
// teardown rather than the ClamAV scan timeout itself.
const timeoutScanner = new ClamAvPrivateAttachmentScanner({
  timeoutMs: 4_000,
  onStage: (stage) => console.log(`ClamAV timeout acceptance checkpoint: ${stage}.`),
});
console.log("ClamAV acceptance: verifying bounded scanner timeout rejection.");
await assert.rejects(
  timeoutScanner.inspect({
    bytes: image,
    mimeType: "image/png",
    sha256Hex: createHash("sha256").update(image).digest("hex"),
  }),
  /scanner_timeout/u,
);
console.log("ClamAV acceptance: bounded scanner timeout rejected.");
console.log(
  "PASS actual ClamAV 1.5.5: synthetic image clean, EICAR detected, digest mismatch denied, stale signatures and scan timeout fail closed.",
);
