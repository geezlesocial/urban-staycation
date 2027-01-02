import { createClamAvPrivateAttachmentScanner } from "../src/lib/private-attachment-scanner.server";
import { processPrivateAttachmentInspection } from "../src/lib/private-attachments.server";

if (process.argv.length !== 2)
  throw new Error("This worker processes one durable inspection job per invocation.");
if (process.env["PRIVATE_ATTACHMENTS_SCANNER_READY"] !== "true")
  throw new Error("The private attachment scanner gate is closed.");

const outcome = await processPrivateAttachmentInspection(createClamAvPrivateAttachmentScanner());
// Deliberately omit attachment IDs, filenames, scan output, and database paths.
console.log(`Private attachment inspection worker: ${outcome.status}`);
