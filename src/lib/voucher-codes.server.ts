import { VoucherRuleError } from "./vouchers";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_PATTERN = /^UV-[0-9A-HJKMNP-TV-Z]{8}(?:-[0-9A-HJKMNP-TV-Z]{8}){3}$/;

function encodeBase32(bytes: Uint8Array): string {
  let accumulator = 0;
  let bits = 0;
  let encoded = "";
  for (const byte of bytes) {
    accumulator = (accumulator << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      encoded += ALPHABET[(accumulator >>> bits) & 31];
      accumulator &= (1 << bits) - 1;
    }
  }
  if (bits > 0) encoded += ALPHABET[(accumulator << (5 - bits)) & 31];
  return encoded;
}

/** Generates code material only. It does not create, activate, or persist a voucher. */
export function generateGiftVoucherCode(): string {
  const entropy = new Uint8Array(20);
  globalThis.crypto.getRandomValues(entropy);
  const encoded = encodeBase32(entropy);
  return `UV-${encoded.match(/.{8}/g)?.join("-") ?? encoded}`;
}

/** Hashes a generated voucher code for private lookup; never persist the plaintext code. */
export async function hashGiftVoucherCode(code: string): Promise<string> {
  const normalized = code.trim().toUpperCase();
  if (!CODE_PATTERN.test(normalized))
    throw new VoucherRuleError("INVALID_INPUT", "Voucher code format is invalid.");
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(normalized),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
