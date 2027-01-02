import { z } from "zod";
import { privateReviewEvidenceEnabled } from "./private-attachments.server";
import { requireStaff, type Caller } from "./access.server";

export const reviewModerationReason = z.enum(["privacy", "policy", "irrelevant", "other"]);
export type ReviewModerationReason = z.infer<typeof reviewModerationReason>;

type ReviewAudit = {
  id: string;
  actor_user_id: string;
  from_status: "pending";
  to_status: "published" | "rejected";
  reason_code: ReviewModerationReason | null;
  created_at: string;
};

type ReviewModerationRpcClient = {
  rpc(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;
};

function rpcClient(caller: Caller) {
  return caller.supabase as unknown as ReviewModerationRpcClient;
}

export async function moderatePrivateReview(
  caller: Caller,
  input: {
    reviewId: string;
    decision: "published" | "rejected";
    reasonCode?: ReviewModerationReason | undefined;
  },
) {
  await requireStaff(caller, "reviews");
  if (!privateReviewEvidenceEnabled())
    throw new Error(
      "Review moderation is unavailable until its managed acceptance gates are open.",
    );
  if (input.decision === "rejected" && !input.reasonCode)
    throw new Error("Choose a reason before rejecting this review.");
  const result = await rpcClient(caller).rpc("moderate_private_review", {
    p_review_id: input.reviewId,
    p_decision: input.decision,
    p_reason_code: input.reasonCode ?? null,
  });
  if (result.error || result.data !== input.decision)
    throw new Error("The review changed or moderation is not authorized. Refresh the queue.");
  return { status: input.decision };
}

export async function listPrivateReviewModerationEvents(caller: Caller, reviewId: string) {
  if (!privateReviewEvidenceEnabled())
    return { ready: false as const, events: [] as ReviewAudit[] };
  const result = await rpcClient(caller).rpc("list_private_review_moderation_events", {
    p_review_id: reviewId,
  });
  if (result.error || !Array.isArray(result.data))
    throw new Error("Authorized review history could not be loaded.");
  const events = result.data.map((value) => {
    if (!value || typeof value !== "object") throw new Error("Review history is invalid.");
    const event = value as Record<string, unknown>;
    if (
      typeof event["id"] !== "string" ||
      typeof event["actor_user_id"] !== "string" ||
      event["from_status"] !== "pending" ||
      (event["to_status"] !== "published" && event["to_status"] !== "rejected") ||
      (event["reason_code"] !== null &&
        !reviewModerationReason.safeParse(event["reason_code"]).success) ||
      typeof event["created_at"] !== "string"
    )
      throw new Error("Review history is invalid.");
    return {
      id: event["id"],
      actor_user_id: event["actor_user_id"],
      from_status: "pending" as const,
      to_status: event["to_status"] as "published" | "rejected",
      reason_code: (event["reason_code"] as ReviewModerationReason | null) ?? null,
      created_at: event["created_at"],
    } satisfies ReviewAudit;
  });
  return { ready: true as const, events };
}
