import { currencyMinorDigits } from "./currency";

const MAX_VOUCHER_MINOR = 2_147_483_647;
const MAX_RECIPIENT_NAME_LENGTH = 120;
const MAX_PERSONAL_MESSAGE_LENGTH = 1_000;

export class VoucherRuleError extends Error {
  constructor(
    public readonly code:
      | "INVALID_POLICY"
      | "INVALID_INPUT"
      | "CURRENCY_MISMATCH"
      | "NOT_REDEEMABLE"
      | "INSUFFICIENT_BALANCE",
    message: string,
  ) {
    super(message);
    this.name = "VoucherRuleError";
  }
}

export type GiftVoucherPolicy = {
  id: string;
  version: number;
  currency: string;
  presetAmountsMinor: readonly number[];
  allowCustomAmount: boolean;
  minCustomAmountMinor: number | null;
  maxCustomAmountMinor: number | null;
};

function amount(value: number, label: string, code: "INVALID_POLICY" | "INVALID_INPUT"): void {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_VOUCHER_MINOR)
    throw new VoucherRuleError(code, `${label} must be a positive integer in the supported range.`);
}

function safeText(value: string, maximum: number, allowLineBreaks: boolean): boolean {
  if (value.length > maximum) return false;
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    const permittedWhitespace =
      allowLineBreaks && (code === 0x09 || code === 0x0a || code === 0x0d);
    if ((code <= 0x1f && !permittedWhitespace) || (code >= 0x7f && code <= 0x9f)) return false;
  }
  return true;
}

/** Validates versioned synthetic or approved voucher purchase rules. */
export function validateGiftVoucherPolicy(policy: GiftVoucherPolicy): void {
  if (!policy.id.trim()) throw new VoucherRuleError("INVALID_POLICY", "Policy ID is required.");
  if (!Number.isSafeInteger(policy.version) || policy.version < 1)
    throw new VoucherRuleError("INVALID_POLICY", "Policy version must be a positive integer.");
  try {
    currencyMinorDigits(policy.currency);
  } catch {
    throw new VoucherRuleError("INVALID_POLICY", "Policy currency is unsupported.");
  }

  for (const preset of policy.presetAmountsMinor) amount(preset, "Preset amount", "INVALID_POLICY");
  if (new Set(policy.presetAmountsMinor).size !== policy.presetAmountsMinor.length)
    throw new VoucherRuleError("INVALID_POLICY", "Preset amounts must be unique.");
  if (policy.presetAmountsMinor.length === 0 && !policy.allowCustomAmount)
    throw new VoucherRuleError(
      "INVALID_POLICY",
      "At least one preset or custom amount is required.",
    );

  if (policy.allowCustomAmount) {
    if (policy.minCustomAmountMinor === null || policy.maxCustomAmountMinor === null)
      throw new VoucherRuleError("INVALID_POLICY", "Custom amount bounds are required.");
    amount(policy.minCustomAmountMinor, "Minimum custom amount", "INVALID_POLICY");
    amount(policy.maxCustomAmountMinor, "Maximum custom amount", "INVALID_POLICY");
    if (policy.minCustomAmountMinor > policy.maxCustomAmountMinor)
      throw new VoucherRuleError("INVALID_POLICY", "Custom amount bounds are reversed.");
  } else if (policy.minCustomAmountMinor !== null || policy.maxCustomAmountMinor !== null) {
    throw new VoucherRuleError(
      "INVALID_POLICY",
      "Disabled custom amounts cannot have active bounds.",
    );
  }
}

export type GiftVoucherPurchaseInput = {
  amountMinor: number;
  currency: string;
  recipientName?: string;
  message?: string;
};

export type ValidatedGiftVoucherPurchase = {
  amountMinor: number;
  currency: string;
  recipientName: string | null;
  message: string | null;
};

/** Checks a purchase request without creating a voucher or accepting payment. */
export function validateGiftVoucherPurchase(
  policy: GiftVoucherPolicy,
  input: GiftVoucherPurchaseInput,
): ValidatedGiftVoucherPurchase {
  validateGiftVoucherPolicy(policy);
  amount(input.amountMinor, "Voucher amount", "INVALID_INPUT");
  if (input.currency !== policy.currency)
    throw new VoucherRuleError(
      "CURRENCY_MISMATCH",
      "Voucher value must use the configured currency.",
    );

  const preset = policy.presetAmountsMinor.includes(input.amountMinor);
  const custom =
    policy.allowCustomAmount &&
    policy.minCustomAmountMinor !== null &&
    policy.maxCustomAmountMinor !== null &&
    input.amountMinor >= policy.minCustomAmountMinor &&
    input.amountMinor <= policy.maxCustomAmountMinor;
  if (!preset && !custom)
    throw new VoucherRuleError(
      "INVALID_INPUT",
      "Voucher amount is not allowed by the active policy.",
    );

  const recipientName = input.recipientName?.trim() ?? "";
  const message = input.message?.trim() ?? "";
  if (recipientName && !safeText(recipientName, MAX_RECIPIENT_NAME_LENGTH, false))
    throw new VoucherRuleError(
      "INVALID_INPUT",
      "Recipient name is too long or contains control characters.",
    );
  if (message && !safeText(message, MAX_PERSONAL_MESSAGE_LENGTH, true))
    throw new VoucherRuleError(
      "INVALID_INPUT",
      "Personal message is too long or contains unsupported characters.",
    );

  return {
    amountMinor: input.amountMinor,
    currency: policy.currency,
    recipientName: recipientName || null,
    message: message || null,
  };
}

export type GiftVoucherState =
  "payment_pending" | "active" | "partially_redeemed" | "redeemed" | "cancelled" | "refunded";

export type GiftVoucherSnapshot = {
  id: string;
  currency: string;
  originalValueMinor: number;
  remainingBalanceMinor: number;
  state: GiftVoucherState;
};

export type GiftVoucherRedemptionPreview =
  | {
      allowed: false;
      reason: "currency_mismatch" | "not_redeemable" | "invalid_amount" | "insufficient_balance";
    }
  | {
      allowed: true;
      currency: string;
      redemptionMinor: number;
      remainingBalanceMinor: number;
      resultingState: "partially_redeemed" | "redeemed";
      idempotencyKey: string;
    };

/** Previews a redemption; a managed transaction must re-lock and recheck the balance. */
export function previewGiftVoucherRedemption(
  voucher: GiftVoucherSnapshot,
  input: { amountMinor: number; currency: string; requestId: string },
): GiftVoucherRedemptionPreview {
  try {
    currencyMinorDigits(voucher.currency);
  } catch {
    throw new VoucherRuleError("INVALID_INPUT", "Voucher snapshot currency is unsupported.");
  }
  if (input.currency !== voucher.currency) return { allowed: false, reason: "currency_mismatch" };
  if (voucher.state !== "active" && voucher.state !== "partially_redeemed")
    return { allowed: false, reason: "not_redeemable" };
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor < 1)
    return { allowed: false, reason: "invalid_amount" };
  if (
    !Number.isSafeInteger(voucher.originalValueMinor) ||
    voucher.originalValueMinor < 1 ||
    voucher.originalValueMinor > MAX_VOUCHER_MINOR
  )
    throw new VoucherRuleError("INVALID_INPUT", "Voucher original value is invalid.");
  if (
    !Number.isSafeInteger(voucher.remainingBalanceMinor) ||
    voucher.remainingBalanceMinor < 1 ||
    voucher.remainingBalanceMinor > voucher.originalValueMinor
  )
    throw new VoucherRuleError("INVALID_INPUT", "Voucher remaining balance is inconsistent.");
  if (
    (voucher.state === "active" && voucher.remainingBalanceMinor !== voucher.originalValueMinor) ||
    (voucher.state === "partially_redeemed" &&
      voucher.remainingBalanceMinor >= voucher.originalValueMinor)
  )
    throw new VoucherRuleError(
      "INVALID_INPUT",
      "Voucher state and remaining balance are inconsistent.",
    );
  if (input.amountMinor > voucher.remainingBalanceMinor)
    return { allowed: false, reason: "insufficient_balance" };
  const voucherId = voucher.id.trim();
  const requestId = input.requestId.trim();
  if (!voucherId || voucherId.length > 128 || !/^[A-Za-z0-9._:-]{1,128}$/.test(requestId))
    throw new VoucherRuleError("INVALID_INPUT", "Voucher and redemption request IDs are required.");

  const remainingBalanceMinor = voucher.remainingBalanceMinor - input.amountMinor;
  return {
    allowed: true,
    currency: voucher.currency,
    redemptionMinor: input.amountMinor,
    remainingBalanceMinor,
    resultingState: remainingBalanceMinor === 0 ? "redeemed" : "partially_redeemed",
    idempotencyKey: `gift-voucher:redeem:${encodeURIComponent(voucherId)}:${encodeURIComponent(requestId)}`,
  };
}
