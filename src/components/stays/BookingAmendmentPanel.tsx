import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { acceptBookingChange, previewBookingChange } from "@/lib/booking.functions";
import { formatMoney } from "@/lib/format";

type BookingForAmendment = {
  reference: string;
  arrival: string;
  departure: string;
  adults: number;
  children: number;
  infants: number;
  totalMinor: number;
  currency: string;
  unitIds: string[];
  unitOptions: Array<{ id: string; name: string; maxGuests: number }>;
};

type Request = Pick<
  BookingForAmendment,
  "reference" | "arrival" | "departure" | "adults" | "children" | "infants" | "unitIds"
>;

type Review = {
  request: Request;
  expectedUpdatedAt: string;
  previousTotalMinor: number;
  currency: string;
  quote: { totalMinor: number; depositMinor: number; balanceMinor: number };
};

export function BookingAmendmentPanel({
  booking,
  onSaved,
}: {
  booking: BookingForAmendment;
  onSaved: () => void;
}) {
  const [arrival, setArrival] = useState(booking.arrival);
  const [departure, setDeparture] = useState(booking.departure);
  const [adults, setAdults] = useState(booking.adults);
  const [children, setChildren] = useState(booking.children);
  const [infants, setInfants] = useState(booking.infants);
  const [unitIds, setUnitIds] = useState(booking.unitIds);
  const [review, setReview] = useState<Review | null>(null);
  const [previewPending, setPreviewPending] = useState(false);
  const [acceptPending, setAcceptPending] = useState(false);
  const previewFn = useServerFn(previewBookingChange);
  const acceptFn = useServerFn(acceptBookingChange);
  const request: Request = {
    reference: booking.reference,
    arrival,
    departure,
    adults,
    children,
    infants,
    unitIds,
  };
  const changed = () => setReview(null);

  return (
    <section
      aria-labelledby="booking-amendment-title"
      className="mt-8 rounded-2xl border border-border bg-card p-5 shadow-soft sm:p-6"
      aria-busy={previewPending || acceptPending}
    >
      <h2 id="booking-amendment-title" className="text-xl font-semibold">
        Change your reservation
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Review the updated price before saving. Changes are checked against current availability.
      </p>
      <form
        className="mt-5 space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (previewPending) return;
          setReview(null);
          setPreviewPending(true);
          void previewFn({ data: request })
            .then((result) => {
              if (!result.ok) {
                toast.error(result.message);
                return;
              }
              setReview({ request: { ...request }, ...result });
            })
            .catch(() => toast.error("We could not calculate the new price. Try again."))
            .finally(() => setPreviewPending(false));
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-2 text-sm font-medium">
            Check-in
            <input
              required
              disabled={previewPending || acceptPending}
              type="date"
              value={arrival}
              onChange={(event) => {
                setArrival(event.target.value);
                changed();
              }}
              className="min-h-11 rounded-lg border border-input bg-background px-3"
            />
          </label>
          <label className="grid gap-2 text-sm font-medium">
            Check-out
            <input
              required
              disabled={previewPending || acceptPending}
              type="date"
              value={departure}
              onChange={(event) => {
                setDeparture(event.target.value);
                changed();
              }}
              className="min-h-11 rounded-lg border border-input bg-background px-3"
            />
          </label>
          <label className="grid gap-2 text-sm font-medium">
            Adults
            <input
              required
              disabled={previewPending || acceptPending}
              type="number"
              min={1}
              max={16}
              value={adults}
              onChange={(event) => {
                setAdults(Number(event.target.value));
                changed();
              }}
              className="min-h-11 rounded-lg border border-input bg-background px-3"
            />
          </label>
          <label className="grid gap-2 text-sm font-medium">
            Children
            <input
              required
              disabled={previewPending || acceptPending}
              type="number"
              min={0}
              max={12}
              value={children}
              onChange={(event) => {
                setChildren(Number(event.target.value));
                changed();
              }}
              className="min-h-11 rounded-lg border border-input bg-background px-3"
            />
          </label>
          <label className="grid gap-2 text-sm font-medium sm:max-w-56">
            Infants
            <input
              required
              disabled={previewPending || acceptPending}
              type="number"
              min={0}
              max={6}
              value={infants}
              onChange={(event) => {
                setInfants(Number(event.target.value));
                changed();
              }}
              className="min-h-11 rounded-lg border border-input bg-background px-3"
            />
          </label>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">Accommodation units</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {booking.unitOptions.map((unit) => (
              <label
                key={unit.id}
                className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border px-3 py-2 text-sm"
              >
                <input
                  type="checkbox"
                  disabled={previewPending || acceptPending}
                  checked={unitIds.includes(unit.id)}
                  onChange={(event) => {
                    setUnitIds((selected) =>
                      event.target.checked
                        ? [...selected, unit.id]
                        : selected.filter((id) => id !== unit.id),
                    );
                    changed();
                  }}
                  className="size-4 accent-primary"
                />
                <span>
                  {unit.name}
                  <span className="block text-xs text-muted-foreground">
                    Up to {unit.maxGuests} guests
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <Button
          type="submit"
          variant="outline"
          disabled={previewPending || acceptPending || unitIds.length === 0}
        >
          {previewPending ? "Checking availability…" : "Review updated price"}
        </Button>
      </form>

      {review && (
        <div className="mt-5 rounded-xl bg-secondary p-4" aria-live="polite">
          <p className="text-sm">
            Current price: {formatMoney(review.previousTotalMinor, review.currency)}
          </p>
          <p className="mt-1 text-lg font-semibold">
            Updated price: {formatMoney(review.quote.totalMinor, review.currency)}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Deposit: {formatMoney(review.quote.depositMinor, review.currency)} · Remaining balance:{" "}
            {formatMoney(review.quote.balanceMinor, review.currency)}
          </p>
          <Button
            type="button"
            className="mt-4 w-full sm:w-auto"
            disabled={acceptPending || previewPending}
            onClick={() => {
              setAcceptPending(true);
              void acceptFn({
                data: {
                  ...review.request,
                  expectedUpdatedAt: review.expectedUpdatedAt,
                  acceptedTotalMinor: review.quote.totalMinor,
                  acceptedCurrency: review.currency,
                },
              })
                .then((result) => {
                  if (!result.ok) {
                    toast.error(result.message);
                    return;
                  }
                  toast.success(
                    "Reservation updated. No payment was taken; contact the team to arrange any balance.",
                  );
                  onSaved();
                })
                .catch(() => toast.error("We could not save the reservation change."))
                .finally(() => setAcceptPending(false));
            }}
          >
            {acceptPending ? "Saving…" : "Accept price and update reservation"}
          </Button>
        </div>
      )}
    </section>
  );
}
