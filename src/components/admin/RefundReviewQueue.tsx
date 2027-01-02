import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatDate, formatMoney } from "@/lib/format";
import { decimalAmountToMinor, type RefundQueueEntry } from "@/lib/refunds";
import { getRefundReviewQueue, reviewRefundRequestFn } from "@/lib/refunds.functions";

export function RefundReviewQueue() {
  const cache = useQueryClient();
  const getQueue = useServerFn(getRefundReviewQueue);
  const review = useServerFn(reviewRefundRequestFn);
  const queue = useQuery({
    queryKey: ["refund-review-queue"],
    queryFn: () => getQueue(),
    retry: false,
    gcTime: 0,
    refetchInterval: 30_000,
  });
  const mutation = useMutation({
    mutationFn: (command: Parameters<typeof reviewRefundRequestFn>[0]["data"]) =>
      review({ data: command }),
    onSuccess: () => {
      toast.success("Refund request decision saved. Provider settlement remains separate.");
      void cache.invalidateQueries({ queryKey: ["refund-review-queue"] });
      void cache.invalidateQueries({ queryKey: ["desk"] });
    },
    onError: (error) => toast.error(error.message || "The refund request was not changed."),
  });

  return (
    <section aria-labelledby="refund-review-queue-title" className="rounded-xl border p-4">
      <div>
        <h2 id="refund-review-queue-title" className="text-xl font-semibold">
          Refund review queue
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Approval reserves an amount for a separately reconciled provider operation. It does not
          call a payment provider or claim that funds were returned.
        </p>
      </div>
      {queue.isPending ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading refund requests…</p>
      ) : queue.isError ? (
        <p role="alert" className="mt-4 text-sm text-destructive">
          The queue is unavailable. This can happen while the managed refund contract or MFA gate is
          closed.
        </p>
      ) : queue.data.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          No refund requests are waiting for review.
        </p>
      ) : (
        <ol className="mt-4 space-y-3">
          {queue.data.map((request) => (
            <RefundReviewCard
              key={request.id}
              request={request}
              busy={mutation.isPending}
              onReview={(decision) => mutation.mutate(decision)}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function RefundReviewCard({
  request,
  busy,
  onReview,
}: {
  request: RefundQueueEntry;
  busy: boolean;
  onReview: (command: Parameters<typeof reviewRefundRequestFn>[0]["data"]) => void;
}) {
  const [paymentId, setPaymentId] = useState(request.payments[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("");
  const selectedPayment = request.payments.find((payment) => payment.id === paymentId);
  return (
    <li className="rounded-lg border p-4">
      <div className="flex flex-wrap justify-between gap-3">
        <div>
          <h3 className="font-semibold">Reservation {request.reference}</h3>
          <p className="text-sm text-muted-foreground">
            {formatDate(request.arrival)} to {formatDate(request.departure)} · request from{" "}
            {new Date(request.created_at).toLocaleString()}
          </p>
        </div>
        <p className="font-semibold">
          Requested {formatMoney(request.requested_amount_minor, request.currency)}
        </p>
      </div>
      <p className="mt-3 whitespace-pre-wrap text-sm">{request.reason}</p>
      <p className="mt-2 break-all text-xs text-muted-foreground">
        Request {request.id} · customer {request.requester_user_id}
      </p>
      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        <form
          className="space-y-3 rounded-lg bg-secondary/50 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            const amountMinor = decimalAmountToMinor(amount, request.currency);
            if (!selectedPayment || !amountMinor) {
              toast.error("Choose a captured payment and enter a valid amount.");
              return;
            }
            if (
              amountMinor > Math.min(request.requested_amount_minor, selectedPayment.amount_minor)
            ) {
              toast.error(
                "The amount exceeds the request or selected payment. The ledger applies further policy checks.",
              );
              return;
            }
            onReview({
              requestId: request.id,
              expectedVersion: request.version,
              decision: "approve",
              paymentId,
              amountMinor,
            });
          }}
        >
          <h4 className="font-semibold">Approve for provider reconciliation</h4>
          <label className="grid gap-1 text-sm">
            Captured payment
            <select
              className="h-10 rounded-md border border-input bg-background px-3"
              value={paymentId}
              onChange={(event) => setPaymentId(event.target.value)}
              disabled={!request.payments.length}
              required
            >
              {request.payments.length === 0 && <option value="">No eligible capture found</option>}
              {request.payments.map((payment) => (
                <option value={payment.id} key={payment.id}>
                  {payment.provider} · {formatMoney(payment.amount_minor, payment.currency)}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            Approved amount ({request.currency})
            <Input
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              required
            />
          </label>
          <Button type="submit" disabled={busy || !request.payments.length}>
            Approve; reconcile separately
          </Button>
        </form>
        <form
          className="space-y-3 rounded-lg bg-secondary/50 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (message.trim().length < 10) {
              toast.error("Add at least 10 characters explaining the decision.");
              return;
            }
            onReview({
              requestId: request.id,
              expectedVersion: request.version,
              decision: "decline",
              message: message.trim(),
            });
          }}
        >
          <h4 className="font-semibold">Decline request</h4>
          <Textarea
            minLength={10}
            maxLength={1000}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            required
          />
          <Button type="submit" variant="outline" disabled={busy}>
            Decline with explanation
          </Button>
        </form>
      </div>
    </li>
  );
}
