import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { formatMoney } from "@/lib/format";
import { paymentActivityDocument } from "@/lib/payment-activity";

export const Route = createFileRoute("/_authenticated/account/payments")({
  head: () => ({
    meta: [
      { title: "Payment activity — My Urban Staycation" },
      { name: "description", content: "Review payment activity recorded for your bookings." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Payments,
});

function Payments() {
  const { userId } = Route.useRouteContext();
  const [page, setPage] = useState(0);
  const size = 20;
  const q = useQuery({
    queryKey: ["my-payment-activity", userId, page],
    refetchInterval: 30000,
    gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("payments")
        .select(
          "id,kind,status,amount_minor,currency,provider,created_at,booking:bookings!inner(reference,arrival,departure)",
        )
        .eq("booking.user_id", userId)
        .order("created_at", { ascending: false })
        .order("id")
        .range(page * size, (page + 1) * size);
      if (error) throw error;
      return data;
    },
  });

  return (
    <div className="container-page py-10 pb-28">
      <p className="eyebrow">Your account</p>
      <h1 className="mt-2 text-4xl font-semibold">Payment activity</h1>
      <p className="mt-3 max-w-2xl text-sm text-muted-foreground">
        Entries come from the booking payment ledger. A pending or failed entry is not a completed
        payment. Downloaded records are not tax invoices or independent provider confirmations.
      </p>
      {q.isPending ? (
        <p className="mt-8 text-muted-foreground">Loading payment activity…</p>
      ) : q.isError ? (
        <p role="alert" className="mt-8 text-destructive">
          Payment activity could not be loaded.{" "}
          <button className="underline" onClick={() => void q.refetch()}>
            Try again
          </button>
        </p>
      ) : q.data.length === 0 ? (
        <div className="mt-8 rounded-2xl bg-card p-10 text-center shadow-soft">
          <h2 className="text-2xl font-semibold">No payment entries yet</h2>
          <p className="mt-2 text-muted-foreground">
            Payment activity appears here when it is recorded against one of your bookings.
          </p>
          <Button asChild className="mt-6 rounded-full">
            <Link to="/account/bookings">View bookings</Link>
          </Button>
          {page > 0 && (
            <Button
              className="mt-3 block w-full"
              variant="outline"
              onClick={() => setPage(page - 1)}
            >
              Previous page
            </Button>
          )}
        </div>
      ) : (
        <>
          <ul className="mt-8 grid gap-4">
            {q.data.slice(0, size).map((payment) => {
              const record = {
                reference: payment.booking.reference,
                kind: payment.kind,
                status: payment.status,
                amountMinor: payment.amount_minor,
                currency: payment.currency,
                provider: payment.provider,
                createdAt: payment.created_at,
              };
              return (
                <li key={payment.id} className="rounded-2xl border border-border bg-card p-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <h2 className="font-semibold">
                        <Link
                          to="/booking/$reference"
                          params={{ reference: payment.booking.reference }}
                          className="underline underline-offset-4"
                        >
                          Booking {payment.booking.reference}
                        </Link>
                      </h2>
                      <p className="mt-1 text-sm capitalize text-muted-foreground">
                        {payment.kind.replace(/_/g, " ")} · {payment.status.replace(/_/g, " ")}
                      </p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        Stay {payment.booking.arrival} to {payment.booking.departure} ·{" "}
                        {payment.provider} ·{" "}
                        {new Intl.DateTimeFormat(undefined, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        }).format(new Date(payment.created_at))}
                      </p>
                    </div>
                    <p className="text-lg font-bold">
                      {formatMoney(payment.amount_minor, payment.currency)}
                    </p>
                  </div>
                  <Button
                    className="mt-4"
                    type="button"
                    variant="outline"
                    onClick={() => {
                      const blob = new Blob([paymentActivityDocument(record)], {
                        type: "text/plain;charset=utf-8",
                      });
                      const url = URL.createObjectURL(blob);
                      const anchor = document.createElement("a");
                      anchor.href = url;
                      anchor.download = `payment-activity-${payment.booking.reference}.txt`;
                      document.body.append(anchor);
                      anchor.click();
                      anchor.remove();
                      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                    }}
                  >
                    Download payment activity record
                  </Button>
                </li>
              );
            })}
          </ul>
          {(page > 0 || q.data.length > size) && (
            <nav
              aria-label="Payment activity history"
              className="mt-4 flex flex-wrap items-center gap-3"
            >
              <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <span>Page {page + 1}</span>
              <Button
                variant="outline"
                disabled={q.data.length <= size}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
