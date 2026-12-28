import type { Json } from "@/integrations/supabase/types";
import type { Caller } from "./access.server";
import { requireStaff } from "./access.server";
import { currentPolicy, limitActions, securityEvent } from "./policy.server";
import { type GuestStayRequestCommand, type StayRequestRecord } from "./stay-requests";

type RpcError = { code?: string; message?: string };
type RpcResult<T> = { data: T | null; error: RpcError | null };
type StayRequestRpc = {
  rpc(
    name:
      | "submit_guest_stay_request"
      | "review_guest_stay_request"
      | "respond_guest_stay_request"
      | "withdraw_guest_stay_request",
    args: Record<string, unknown>,
  ): Promise<RpcResult<string | number>>;
};
type StayRequestReader = {
  from(name: "guest_stay_requests"): {
    select(columns: string): {
      eq(
        column: "booking_id",
        value: string,
      ): {
        order(
          column: "created_at",
          options: { ascending: boolean },
        ): Promise<{
          data: StayRequestRecord[] | null;
          error: RpcError | null;
        }>;
      };
      in(
        column: "booking_id",
        values: string[],
      ): Promise<{
        data: Array<StayRequestRecord & { booking_id: string }> | null;
        error: RpcError | null;
      }>;
    };
  };
};

export function guestStayRequestsReady() {
  return process.env["MANAGED_GUEST_STAY_REQUEST_RPC_READY"] === "true" && currentPolicy().allowed;
}

function requireReady() {
  if (!guestStayRequestsReady())
    throw new Error(
      "Stay-change requests are unavailable until the managed security contract is accepted.",
    );
}

function rpcClient(caller: Caller) {
  return caller.supabase as unknown as StayRequestRpc;
}

function mutationMessage(error: RpcError | null) {
  const message = error?.message ?? "";
  if (message.includes("VERSION_CONFLICT"))
    return "This request changed in another session. Refresh before continuing.";
  if (message.includes("MFA_REQUIRED"))
    return "Verify your authenticator with MFA before reviewing requests.";
  if (message.includes("ALREADY_OPEN"))
    return "A request of this type is already open for this stay.";
  if (message.includes("INPUT_INVALID"))
    return "Some request details are invalid. Review the fields and try again.";
  if (message.includes("FORBIDDEN")) return "You are not authorized to access this request.";
  return "The stay request was not changed. Refresh and try again.";
}

async function checkedRpc<T>(result: Promise<RpcResult<T>>) {
  const { data, error } = await result;
  if (error || data === null) throw new Error(mutationMessage(error));
  return data;
}

export async function readGuestStayRequests(caller: Caller, bookingId: string) {
  requireReady();
  const client = caller.supabase as unknown as StayRequestReader;
  const result = await client
    .from("guest_stay_requests")
    .select(
      "id,request_type,details,applicant_response,review_message,status,version,created_at,updated_at",
    )
    .eq("booking_id", bookingId)
    .order("created_at", { ascending: true });
  if (result.error) throw new Error("Stay request history is unavailable.");
  return result.data ?? [];
}

export async function readStayRequestsForBookings(caller: Caller, bookingIds: string[]) {
  requireReady();
  if (!bookingIds.length) return [];
  const client = caller.supabase as unknown as StayRequestReader;
  const result = await client
    .from("guest_stay_requests")
    .select(
      "id,booking_id,request_type,details,applicant_response,review_message,status,version,created_at,updated_at",
    )
    .in("booking_id", bookingIds);
  if (result.error) throw new Error("Stay requests could not be loaded.");
  return result.data ?? [];
}

export async function submitGuestStayRequest(caller: Caller, command: GuestStayRequestCommand) {
  requireReady();
  const { data, error } = await caller.supabase.auth.getUser();
  if (
    error ||
    data.user?.id !== caller.userId ||
    !data.user.email_confirmed_at ||
    data.user.is_anonymous
  )
    throw new Error("Verify your account before requesting a stay change.");
  const result = await checkedRpc(
    rpcClient(caller).rpc("submit_guest_stay_request", {
      p_booking: command.bookingId,
      p_idempotency_key: command.idempotencyKey,
      p_request_type: command.requestType,
      p_details: command.details as unknown as Json,
    }),
  );
  return { id: String(result) };
}

export type StayRequestDecisionInput = {
  requestId: string;
  expectedVersion: number;
  decision: "request_information" | "approve_pending_reconciliation" | "decline";
  message?: string | undefined;
};
export type StayRequestResponseInput = {
  requestId: string;
  expectedVersion: number;
  response: string;
};
export type StayRequestWithdrawalInput = { requestId: string; expectedVersion: number };

export async function reviewGuestStayRequest(caller: Caller, command: StayRequestDecisionInput) {
  await requireStaff(caller, "bookings");
  requireReady();
  limitActions("mutation", caller.userId, 60);
  await checkedRpc(
    rpcClient(caller).rpc("review_guest_stay_request", {
      p_request: command.requestId,
      p_expected_version: command.expectedVersion,
      p_decision: command.decision,
      p_message: command.message ?? null,
    }),
  );
  securityEvent("staff_write", `stay_request:${command.decision}`);
  return true;
}

export async function respondGuestStayRequest(caller: Caller, command: StayRequestResponseInput) {
  requireReady();
  const { data, error } = await caller.supabase.auth.getUser();
  if (
    error ||
    data.user?.id !== caller.userId ||
    !data.user.email_confirmed_at ||
    data.user.is_anonymous
  )
    throw new Error("Verify your account before replying to a stay request.");
  await checkedRpc(
    rpcClient(caller).rpc("respond_guest_stay_request", {
      p_request: command.requestId,
      p_expected_version: command.expectedVersion,
      p_response: command.response,
    }),
  );
  return true;
}

export async function withdrawGuestStayRequest(
  caller: Caller,
  command: StayRequestWithdrawalInput,
) {
  requireReady();
  const { data, error } = await caller.supabase.auth.getUser();
  if (
    error ||
    data.user?.id !== caller.userId ||
    !data.user.email_confirmed_at ||
    data.user.is_anonymous
  )
    throw new Error("Verify your account before withdrawing a stay request.");
  await checkedRpc(
    rpcClient(caller).rpc("withdraw_guest_stay_request", {
      p_request: command.requestId,
      p_expected_version: command.expectedVersion,
    }),
  );
  return true;
}
