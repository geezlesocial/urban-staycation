import { z } from "zod";

const uuid = z.uuid();
const amountMinor = z.number().int().positive().max(100_000_000);

export const refundRequestInput = z.object({
  bookingId: uuid,
  idempotencyKey: uuid,
  requestedAmountMinor: amountMinor,
  reason: z.string().trim().min(10).max(1000),
});

export const refundWithdrawalInput = z.object({
  requestId: uuid,
  expectedVersion: z.number().int().positive(),
});

export const refundReviewInput = z
  .object({
    requestId: uuid,
    expectedVersion: z.number().int().positive(),
    decision: z.enum(["approve", "decline"]),
    paymentId: uuid.optional(),
    amountMinor: amountMinor.optional(),
    message: z.string().trim().min(10).max(1000).optional(),
  })
  .superRefine((value, context) => {
    if (value.decision === "approve" && (!value.paymentId || !value.amountMinor)) {
      context.addIssue({ code: "custom", message: "Choose a captured payment and amount." });
    }
    if (value.decision === "decline" && !value.message) {
      context.addIssue({ code: "custom", message: "A reason is required to decline a request." });
    }
  });

export type RefundActivity = {
  request_id: string;
  refund_id: string | null;
  requested_amount_minor: number;
  approved_amount_minor: number | null;
  currency: string;
  request_status: "submitted" | "approved_pending_reconciliation" | "declined" | "withdrawn";
  refund_status: "reserved" | "processing" | "completed" | "failed" | "review" | null;
  request_version: number;
  created_at: string;
  updated_at: string;
};

export type RefundQueueEntry = {
  id: string;
  booking_id: string;
  reference: string;
  arrival: string;
  departure: string;
  requester_user_id: string;
  requested_amount_minor: number;
  currency: string;
  reason: string;
  version: number;
  created_at: string;
  payments: Array<{
    id: string;
    amount_minor: number;
    currency: string;
    provider: string;
  }>;
};

export function refundDashboardEnabled(rpcReady: boolean, policyAllowed: boolean) {
  return rpcReady && policyAllowed;
}

export function decimalAmountToMinor(value: string, currency: string) {
  const digits =
    new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  const pattern = digits === 0 ? /^\d+$/ : new RegExp(`^\\d+(?:\\.\\d{1,${digits}})?$`);
  const normalized = value.trim();
  if (!pattern.test(normalized)) return null;
  const [whole = "0", fraction = ""] = normalized.split(".");
  const minor = Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, "0") || "0");
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}
