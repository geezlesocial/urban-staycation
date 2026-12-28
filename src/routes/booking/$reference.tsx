import { bookingUpdates } from "@/lib/notices";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { QuoteLines } from "@/components/stays/BookingPanel";
import { GuestActions } from "@/components/stays/GuestActions";
import { BookingAmendmentPanel } from "@/components/stays/BookingAmendmentPanel";
import { RefundRequestPanel } from "@/components/stays/RefundRequestPanel";
import { useAuth } from "@/hooks/use-auth";
import { cancelBooking, confirmBooking, getBooking } from "@/lib/booking.functions";
import { CANCELLATION, formatDate, formatMoney, label, STATUS_LABELS } from "@/lib/format";

export const Route = createFileRoute("/booking/$reference")({
  validateSearch: (q: Record<string, unknown>): { t?: string } => {
    const t = q["t"];
    return typeof t === "string" && /^[a-f0-9]{48}$/.test(t) ? { t } : {};
  },
  head: () => ({
    meta: [
      { title: "Your booking — My Urban Staycation" },
      { name: "description", content: "View the status and details of your booking." },
      { name: "robots", content: "noindex" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: BookingPage,
});

function BookingPage() {
  const { reference } = Route.useParams();
  const { t } = Route.useSearch();
  const { user, loading } = useAuth();
  const qc = useQueryClient();
  const getFn = useServerFn(getBooking);
  const confirmFn = useServerFn(confirmBooking);
  const cancelFn = useServerFn(cancelBooking);
  const returnKey = `pay-return:${reference}`;
  const token = t ?? (typeof window !== "undefined" ? sessionStorage.getItem(returnKey) : null);
  const access = { reference, ...(token ? { token } : {}) };
  const q = useQuery({
    queryKey: ["booking", reference, token, user?.id],
    gcTime: 0,
    queryFn: () => getFn({ data: access }),
    enabled: !loading,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.status === "awaiting_payment" ||
      query.state.data?.status === "hold" ||
      query.state.data?.status === "pending_request" ||
      query.state.data?.status === "confirmed"
        ? 15_000
        : false,
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["booking", reference] });
  const confirm = useMutation({
    mutationFn: () => confirmFn({ data: access }),
    onSuccess: (r) => {
      if (!r.ok) toast.error(r.message);
      else if (r.redirectUrl) {
        if (t) sessionStorage.setItem(returnKey, t);
        window.location.assign(r.redirectUrl);
      }
      refresh();
    },
    onError: () => toast.error("We could not complete that step. Please try again."),
  });
  const cancel = useMutation({
    mutationFn: () => cancelFn({ data: access }),
    onSuccess: (r) => {
      if (r.ok) toast.success("Booking cancelled");
      else toast.error(r.message);
      refresh();
    },
    onError: () => toast.error("We could not cancel this booking."),
  });

  if (q.isPending)
    return (
      <div className="container-page py-24 text-center text-muted-foreground">
        Loading your booking…
      </div>
    );
  if (q.isError || !q.data) {
    return (
      <div className="container-page py-32 text-center">
        <h1 className="text-3xl">We could not open that booking</h1>
        <p className="mx-auto mt-3 max-w-md text-muted-foreground">
          Use the private link you were given at checkout, or sign in with the account that made the
          booking.
        </p>
        <Button asChild className="mt-6 rounded-full">
          <Link to="/auth">Sign in</Link>
        </Button>
      </div>
    );
  }
  const b = q.data;
  const guests = b.adults + b.children;
  const notices = bookingUpdates(b);
  const policy = CANCELLATION[b.snapshot.cancellationPolicy];
  const cancellable =
    b.status === "hold" || b.status === "pending_request" || b.status === "awaiting_payment";

  return (
    <div className="container-page max-w-5xl py-10 pb-28">
      <p className="eyebrow">Booking {b.reference}</p>
      <h1 className="mt-2 text-4xl font-semibold" data-testid="booking-status">
        {label(STATUS_LABELS, b.status)}
      </h1>
      {notices.length > 0 && (
        <section
          aria-labelledby="stay-updates"
          className="mt-5 rounded-xl bg-secondary p-4 text-sm"
        >
          <h2 id="stay-updates" className="font-sans text-base font-bold">
            Stay updates
          </h2>
          <ul className="mt-2 list-disc space-y-2 pl-5" aria-live="polite">
            {notices.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </section>
      )}
      <GuestActions booking={b} verified={Boolean(user?.email_confirmed_at)} />
      {user && b.actions.owner && (
        <Link
          to="/account/messages"
          search={{ reference }}
          className="mt-4 inline-block font-semibold text-primary underline"
        >
          Ask the reservations team about a change, cancellation or refund
        </Link>
      )}
      {b.canAmend && <BookingAmendmentPanel key={b.updatedAt} booking={b} onSaved={refresh} />}

      {b.status === "hold" && b.holdExpiresAt && (
        <div
          className="mt-6 rounded-2xl border border-champagne bg-champagne-soft p-6"
          role="status"
        >
          <p className="text-sm font-semibold">
            Your dates are held until{" "}
            {new Date(b.holdExpiresAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
            . Finish below before the hold runs out.
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            {b.nextStep === "pay"
              ? `Sandbox only: test ${formatMoney(b.depositMinor, b.currency)} with PayMongo. Do not use real payment details.`
              : "This is sent as a booking request. No money is taken now; the team reviews it and arranges payment with you."}
          </p>
          <Button
            size="lg"
            className="mt-4 rounded-xl font-bold"
            disabled={confirm.isPending}
            onClick={() => confirm.mutate()}
          >
            {confirm.isPending
              ? "Working…"
              : b.nextStep === "pay"
                ? `Pay ${formatMoney(b.depositMinor, b.currency)}`
                : "Send booking request"}
          </Button>
        </div>
      )}
      {b.status === "pending_request" && (
        <p className="mt-6 rounded-2xl bg-secondary p-6 text-sm" role="status">
          Your request is with the team and your dates stay reserved while they review it. Nothing
          has been charged.
        </p>
      )}
      {b.status === "awaiting_payment" && (
        <p className="mt-6 rounded-2xl bg-secondary p-6 text-sm" role="status">
          We are waiting for the payment partner to confirm your payment. This page updates on its
          own.
        </p>
      )}
      {b.status === "expired" && (
        <p className="mt-6 rounded-2xl bg-secondary p-6 text-sm" role="status">
          The hold ran out and the dates were released.{" "}
          <Link
            to="/stays/$slug"
            params={{ slug: b.property.slug }}
            className="font-semibold text-primary underline"
          >
            Start again
          </Link>
        </p>
      )}

      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-8">
          <section className="overflow-hidden rounded-2xl border border-border bg-card">
            {b.property.coverImage && (
              <img
                src={b.property.coverImage}
                alt=""
                className="aspect-[21/9] w-full object-cover"
              />
            )}
            <div className="p-6">
              <h2 className="text-2xl font-semibold">
                <Link
                  to="/stays/$slug"
                  params={{ slug: b.property.slug }}
                  className="hover:underline"
                >
                  {b.property.name}
                </Link>
              </h2>
              <p className="text-sm text-muted-foreground">
                {b.property.neighbourhood ? `${b.property.neighbourhood}, ` : ""}
                {b.property.destination}
              </p>
              <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">Check-in</dt>
                  <dd className="font-semibold">
                    {formatDate(b.arrival)}, from {b.snapshot.checkInTime}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Check-out</dt>
                  <dd className="font-semibold">
                    {formatDate(b.departure)}, by {b.snapshot.checkOutTime}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Guests</dt>
                  <dd className="font-semibold">
                    {guests} guest{guests === 1 ? "" : "s"}
                    {b.infants ? `, ${b.infants} infant${b.infants === 1 ? "" : "s"}` : ""}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Units</dt>
                  <dd className="font-semibold">{b.snapshot.units?.join(", ") ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Lead guest</dt>
                  <dd className="font-semibold">
                    {b.guestName}
                    <span className="block font-normal text-muted-foreground">{b.guestEmail}</span>
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Cancellation</dt>
                  <dd className="font-semibold">
                    {policy?.label ?? b.snapshot.cancellationPolicy}
                    <span className="block font-normal text-muted-foreground">
                      {policy?.detail}
                    </span>
                  </dd>
                </div>
              </dl>
              {b.specialRequests && (
                <p className="mt-5 rounded-xl bg-secondary p-4 text-sm">
                  <span className="font-semibold">Special requests: </span>
                  {b.specialRequests}
                </p>
              )}
            </div>
          </section>
          <section aria-labelledby="history-title">
            <h2 id="history-title" className="text-xl font-semibold">
              Booking history
            </h2>
            <ol className="mt-4 space-y-3 border-l-2 border-border pl-5">
              {b.events.map((e, i) => (
                <li key={i} className="text-sm">
                  <span className="font-semibold">{label(STATUS_LABELS, e.status)}</span>
                  {e.note ? ` — ${e.note}` : ""}
                  <span className="block text-xs text-muted-foreground">
                    {new Date(e.at).toLocaleString("en-GB", {
                      timeZone: b.property.timezone,
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}{" "}
                    ({b.property.timezone})
                  </span>
                </li>
              ))}
            </ol>
          </section>
          {t && !user && (
            <p className="rounded-xl bg-secondary p-4 text-sm">
              Keep this page's address somewhere safe. It is your private link to this booking.
            </p>
          )}
        </div>
        <aside className="h-fit space-y-6 rounded-2xl border border-border bg-card p-6 shadow-soft">
          <div>
            <h2 className="font-sans text-base font-extrabold">Price agreed at booking</h2>
            <div className="mt-4">
              {b.snapshot.quote ? (
                <QuoteLines quote={b.snapshot.quote} />
              ) : (
                <p className="font-bold">{formatMoney(b.totalMinor, b.currency)}</p>
              )}
            </div>
          </div>
          <div className="border-t border-border pt-5">
            <h2 className="font-sans text-base font-extrabold">Payments</h2>
            {b.payments.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">No payments recorded.</p>
            ) : (
              <ul className="mt-3 space-y-2 text-sm">
                {b.payments.map((p, i) => (
                  <li key={i} className="flex justify-between gap-3">
                    <span className="capitalize">
                      {p.kind} · {p.status}
                    </span>
                    <span className="font-semibold">{formatMoney(p.amountMinor, p.currency)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {b.isBookingOwner && (
            <RefundRequestPanel
              bookingId={b.id}
              reference={b.reference}
              bookingStatus={b.status}
              currency={b.currency}
              totalMinor={b.totalMinor}
              payments={b.payments}
            />
          )}
          {cancellable && (
            <Button
              variant="outline"
              className="w-full"
              disabled={cancel.isPending}
              onClick={() => {
                if (window.confirm("Cancel this booking and release the dates?")) cancel.mutate();
              }}
            >
              Cancel and release dates
            </Button>
          )}
        </aside>
      </div>
    </div>
  );
}
