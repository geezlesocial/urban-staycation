import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatMoney } from "@/lib/format";
import { decimalAmountToMinor, type RefundActivity } from "@/lib/refunds";
import {
  getRefundActivity,
  submitRefundRequestFn,
  withdrawRefundRequestFn,
} from "@/lib/refunds.functions";

const statusLabels: Record<RefundActivity["request_status"], string> = {
  submitted: "Waiting for administrator review",
  approved_pending_reconciliation: "Approved; provider reconciliation is pending",
  declined: "Request declined",
  withdrawn: "Request withdrawn",
};

export function RefundRequestPanel({
  bookingId,
  reference,
  bookingStatus,
  currency,
  totalMinor,
  payments,
}: {
  bookingId: string;
  reference: string;
  bookingStatus: string;
  currency: string;
  totalMinor: number;
  payments: Array<{ kind: string; status: string; amountMinor: number; currency: string }>;
}) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const cache = useQueryClient();
  const getActivity = useServerFn(getRefundActivity);
  const submit = useServerFn(submitRefundRequestFn);
  const withdraw = useServerFn(withdrawRefundRequestFn);
  const activity = useQuery({
    queryKey: ["refund-activity", bookingId],
    queryFn: () => getActivity({ data: { bookingId } }),
    retry: false,
    gcTime: 0,
  });
  const submitMutation = useMutation({
    mutationFn: (requestedAmountMinor: number) =>
      submit({
        data: {
          bookingId,
          idempotencyKey: crypto.randomUUID(),
          requestedAmountMinor,
          reason: reason.trim(),
        },
      }),
    onSuccess: () => {
      setAmount("");
      setReason("");
      toast.success("Refund review request submitted. No refund has been issued.");
      void cache.invalidateQueries({ queryKey: ["refund-activity", bookingId] });
    },
    onError: (error) => toast.error(error.message || "The request could not be submitted."),
  });
  const withdrawMutation = useMutation({
    mutationFn: (request: RefundActivity) =>
      withdraw({
        data: { requestId: request.request_id, expectedVersion: request.request_version },
      }),
    onSuccess: () => {
      toast.success("Refund review request withdrawn.");
      void cache.invalidateQueries({ queryKey: ["refund-activity", bookingId] });
    },
    onError: (error) => toast.error(error.message || "The request could not be withdrawn."),
  });
  const capturedMinor = Math.min(
    totalMinor,
    payments.reduce(
      (sum, payment) =>
        payment.kind !== "refund" &&
        ["paid", "refunded"].includes(payment.status) &&
        payment.currency === currency
          ? sum + payment.amountMinor
          : sum,
      0,
    ),
  );
  const canRequest = ["cancelled", "completed"].includes(bookingStatus) && capturedMinor > 0;

  if (activity.isPending)
    return <p className="text-sm text-muted-foreground">Loading refund activity…</p>;
  if (activity.isError)
    return (
      <p role="alert" className="text-sm text-destructive">
        Refund review status could not be loaded. Refresh this booking before submitting a request.
      </p>
    );
  if (!activity.data.enabled)
    return (
      <p className="text-sm text-muted-foreground">
        Refund review is not available yet. No refund action has been enabled.
      </p>
    );

  const requests = activity.data.requests;
  return (
    <section aria-labelledby="refund-review-title" className="space-y-4 border-t pt-5">
      <div>
        <h2 id="refund-review-title" className="font-sans text-base font-extrabold">
          Refund review
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          A request asks the team to review your booking policy and payment ledger. It does not
          cancel the reservation, approve a refund, or move money.
        </p>
      </div>
      {requests.length > 0 && (
        <ol className="space-y-3">
          {requests.map((request) => (
            <li key={request.request_id} className="rounded-lg border p-3 text-sm">
              <p className="font-semibold">{statusLabels[request.request_status]}</p>
              <p className="mt-1">
                Requested {formatMoney(request.requested_amount_minor, request.currency)}
                {request.approved_amount_minor !== null &&
                  ` · reviewed ${formatMoney(request.approved_amount_minor, request.currency)}`}
              </p>
              {request.refund_status && (
                <p className="mt-1 text-muted-foreground">
                  Provider reconciliation: {request.refund_status.replaceAll("_", " ")}. A provider
                  result must be confirmed before this is reported as settled.
                </p>
              )}
              {request.request_status === "submitted" && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="mt-3"
                  disabled={withdrawMutation.isPending}
                  onClick={() => withdrawMutation.mutate(request)}
                >
                  Withdraw request
                </Button>
              )}
            </li>
          ))}
        </ol>
      )}
      {canRequest ? (
        <form
          className="space-y-3 rounded-lg bg-secondary/60 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            const amountMinor = decimalAmountToMinor(amount, currency);
            if (!amountMinor || amountMinor > capturedMinor) {
              toast.error(`Enter a valid amount up to ${formatMoney(capturedMinor, currency)}.`);
              return;
            }
            submitMutation.mutate(amountMinor);
          }}
        >
          <label className="grid gap-1 text-sm font-medium">
            Amount requested ({currency})
            <Input
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              aria-describedby={`refund-cap-${reference}`}
              required
            />
            <span
              id={`refund-cap-${reference}`}
              className="text-xs font-normal text-muted-foreground"
            >
              Captured payment records total at most {formatMoney(capturedMinor, currency)}. Final
              eligibility depends on the booked cancellation policy and reconciled ledger.
            </span>
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Reason for your request
            <Textarea
              minLength={10}
              maxLength={1000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              required
            />
          </label>
          <Button type="submit" disabled={submitMutation.isPending}>
            {submitMutation.isPending ? "Submitting…" : "Request refund review"}
          </Button>
        </form>
      ) : (
        !requests.length && (
          <p className="text-sm text-muted-foreground">
            A refund review request is available after a completed or cancelled stay with a recorded
            payment.
          </p>
        )
      )}
    </section>
  );
}
