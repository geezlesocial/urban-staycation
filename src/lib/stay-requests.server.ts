import type { Json } from "@/integrations/supabase/types";
import type { Caller } from "./access.server";
import { requireStaff } from "./access.server";
import { currentPolicy, limitActions, securityEvent } from "./policy.server";
import {
  type GuestStayRequestCommand,
  type GuestStayRequestRecord,
  type StayRequestEventRecord,
  type StayRequestRecord,
} from "./stay-requests";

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
  from(name: "bookings"): {
    select(columns: string): {
      eq(
        column: "id",
        value: string,
      ): {
        maybeSingle(): Promise<{ data: { user_id: string } | null; error: RpcError | null }>;
      };
    };
  };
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
  from(name: "guest_stay_request_events"): {
    select(columns: string): {
      in(
        column: "request_id",
        values: string[],
      ): {
        order(
          column: "created_at",
          options: { ascending: boolean },
        ): Promise<{
          data: Array<StayRequestEventRecord & { request_id: string }> | null;
          error: RpcError | null;
        }>;
      };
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
  if (!caller.userId) throw new Error("Stay request history is unavailable.");
  const ownership = await client
    .from("bookings")
    .select("user_id")
    .eq("id", bookingId)
    .maybeSingle();
  if (ownership.error || ownership.data?.user_id !== caller.userId)
    throw new Error("Stay request history is unavailable.");
  const result = await client
    .from("guest_stay_requests")
    .select(
      "id,request_type,details,applicant_response,review_message,status,version,created_at,updated_at",
    )
    .eq("booking_id", bookingId)
    .order("created_at", { ascending: true });
  if (result.error) throw new Error("Stay request history is unavailable.");
  const requests = result.data ?? [];
  if (!requests.length) return [] satisfies GuestStayRequestRecord[];

  // The booking owner is checked before this service-role projection is called.
  // Constrain event reads to this booking's request IDs and select only guest-visible
  // status/message fields; actor identities and internal operational notes are omitted.
  const historyResult = await client
    .from("guest_stay_request_events")
    .select("request_id,from_status,to_status,message,request_version,created_at")
    .in(
      "request_id",
      requests.map((request) => request.id),
    )
    .order("created_at", { ascending: true });
  if (historyResult.error) throw new Error("Stay request history is unavailable.");
  const eventsByRequest = new Map<string, StayRequestEventRecord[]>();
  for (const row of historyResult.data ?? []) {
    const event: StayRequestEventRecord = {
      from_status: row.from_status,
      to_status: row.to_status,
      message: row.message,
      request_version: row.request_version,
      created_at: row.created_at,
    };
    const request_id = row.request_id;
    const events = eventsByRequest.get(request_id) ?? [];
    events.push(event);
    eventsByRequest.set(request_id, events);
  }
  return requests.map((request) => ({
    ...request,
    history: eventsByRequest.get(request.id) ?? [],
  })) satisfies GuestStayRequestRecord[];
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
