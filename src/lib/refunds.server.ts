import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { currentPolicy, limitActions, securityEvent } from "./policy.server";
import { requireStaff, type Caller } from "./access.server";
import { refundDashboardEnabled, type RefundActivity, type RefundQueueEntry } from "./refunds";

type RpcError = { code?: string; message?: string };
type RpcResult<T> = { data: T | null; error: RpcError | null };
type RefundRpc = {
  rpc<T>(name: string, args: Record<string, unknown>): Promise<RpcResult<T>>;
};
type RefundAdminRow = {
  id: string;
  booking_id: string;
  requester_user_id: string;
  requested_amount_minor: number;
  currency: string;
  reason: string;
  version: number;
  created_at: string;
  booking: {
    reference: string;
    arrival: string;
    departure: string;
    payments: Array<{
      id: string;
      kind: string;
      status: string;
      amount_minor: number;
      currency: string;
      provider: string;
    }>;
  };
};
type RefundAdminReader = {
  from(name: "booking_refund_requests"): {
    select(columns: string): {
      eq(
        column: "status",
        value: "submitted",
      ): {
        order(
          column: "created_at",
          options: { ascending: false },
        ): {
          limit(count: number): Promise<{ data: RefundAdminRow[] | null; error: RpcError | null }>;
        };
      };
    };
  };
};

export function refundReconciliationReady() {
  return refundDashboardEnabled(
    process.env["MANAGED_REFUND_RECONCILIATION_RPC_READY"] === "true",
    currentPolicy().allowed,
  );
}

function requireReady() {
  if (!refundReconciliationReady())
    throw new Error(
      "Refund review is unavailable until its managed security contract is accepted.",
    );
}

function rpc(caller: Caller) {
  return caller.supabase as unknown as RefundRpc;
}

function safeError(error: RpcError | null) {
  const message = error?.message ?? "";
  if (message.includes("VERSION_CONFLICT"))
    return "This refund request changed in another session. Refresh and try again.";
  if (message.includes("AAL2_REQUIRED"))
    return "Verify your authenticator with MFA before reviewing refund requests.";
  if (message.includes("FORBIDDEN")) return "You are not authorized to access this refund request.";
  if (message.includes("AMOUNT_EXCEEDS") || message.includes("APPROVED_AMOUNT_INVALID"))
    return "That amount exceeds the reconciled refundable balance.";
  if (message.includes("CAPTURE_NOT_RECONCILABLE"))
    return "That payment is not eligible for refund reconciliation.";
  if (message.includes("IDEMPOTENCY_CONFLICT"))
    return "This request key was already used with different details.";
  return "The refund request was not changed. Refresh and review the payment ledger.";
}

async function checkedRpc<T>(result: Promise<RpcResult<T>>) {
  const { data, error } = await result;
  if (error) throw new Error(safeError(error));
  return data as T;
}

async function requireVerifiedCustomer(caller: Caller) {
  const { data, error } = await caller.supabase.auth.getUser();
  if (
    error ||
    data.user?.id !== caller.userId ||
    !data.user.email_confirmed_at ||
    data.user.is_anonymous
  )
    throw new Error("Verify your account before managing a refund request.");
}

export async function readRefundActivity(caller: Caller, bookingId: string) {
  if (!refundReconciliationReady())
    return { enabled: false as const, requests: [] as RefundActivity[] };
  await requireVerifiedCustomer(caller);
  const data = await checkedRpc<RefundActivity[] | null>(
    rpc(caller).rpc<RefundActivity[]>("read_booking_refund_activity", { p_booking: bookingId }),
  );
  return { enabled: true as const, requests: data ?? [] };
}

export async function submitRefundRequest(
  caller: Caller,
  command: {
    bookingId: string;
    idempotencyKey: string;
    requestedAmountMinor: number;
    reason: string;
  },
) {
  requireReady();
  await requireVerifiedCustomer(caller);
  limitActions("mutation", caller.userId, 30);
  const data = await checkedRpc<string>(
    rpc(caller).rpc<string>("submit_booking_refund_request", {
      p_booking: command.bookingId,
      p_idempotency_key: command.idempotencyKey,
      p_requested_amount_minor: command.requestedAmountMinor,
      p_reason: command.reason,
    }),
  );
  return { requestId: String(data) };
}

export async function withdrawRefundRequest(
  caller: Caller,
  command: { requestId: string; expectedVersion: number },
) {
  requireReady();
  await requireVerifiedCustomer(caller);
  limitActions("mutation", caller.userId, 30);
  await checkedRpc<number>(
    rpc(caller).rpc<number>("withdraw_booking_refund_request", {
      p_request: command.requestId,
      p_expected_version: command.expectedVersion,
    }),
  );
  return true;
}

export async function readRefundQueue(caller: Caller): Promise<RefundQueueEntry[]> {
  requireReady();
  const role = await requireStaff(caller, "refunds");
  if ((role !== "owner" && role !== "admin") || caller.claims?.aal !== "aal2")
    throw new Error("Verify your administrator account with MFA before reviewing refund requests.");
  const db = supabaseAdmin as unknown as RefundAdminReader;
  const result = await db
    .from("booking_refund_requests")
    .select(
      "id,booking_id,requester_user_id,requested_amount_minor,currency,reason,version,created_at,booking:bookings!inner(reference,arrival,departure,payments(id,kind,status,amount_minor,currency,provider))",
    )
    .eq("status", "submitted")
    .order("created_at", { ascending: false })
    .limit(100);
  if (result.error) throw new Error("Refund review queue could not be loaded.");
  return (result.data ?? []).map((row) => ({
    id: row.id,
    booking_id: row.booking_id,
    reference: row.booking.reference,
    arrival: row.booking.arrival,
    departure: row.booking.departure,
    requester_user_id: row.requester_user_id,
    requested_amount_minor: row.requested_amount_minor,
    currency: row.currency,
    reason: row.reason,
    version: row.version,
    created_at: row.created_at,
    payments: row.booking.payments
      .filter(
        (payment) =>
          payment.kind !== "refund" &&
          ["paid", "refunded"].includes(payment.status) &&
          payment.currency === row.currency,
      )
      .map(({ id, amount_minor, currency, provider }) => ({
        id,
        amount_minor,
        currency,
        provider,
      })),
  }));
}

export async function reviewRefundRequest(
  caller: Caller,
  command: {
    requestId: string;
    expectedVersion: number;
    decision: "approve" | "decline";
    paymentId?: string | undefined;
    amountMinor?: number | undefined;
    message?: string | undefined;
  },
) {
  requireReady();
  const role = await requireStaff(caller, "refunds");
  if ((role !== "owner" && role !== "admin") || caller.claims?.aal !== "aal2")
    throw new Error("Verify your administrator account with MFA before reviewing refund requests.");
  limitActions("mutation", caller.userId, 30);
  await checkedRpc<string | null>(
    rpc(caller).rpc<string | null>("review_booking_refund_request", {
      p_request: command.requestId,
      p_expected_version: command.expectedVersion,
      p_decision: command.decision,
      p_payment: command.paymentId ?? null,
      p_amount_minor: command.amountMinor ?? null,
      p_message: command.message ?? null,
    }),
  );
  securityEvent("staff_write", `refund_request:${command.decision}`);
  return true;
}
