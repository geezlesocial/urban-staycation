import { stayCalendar } from "@/lib/calendar";
import { Link } from "@tanstack/react-router";
import { useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { submitGuestAction, type getBooking } from "@/lib/booking.functions";
import { outstanding } from "@/lib/guest-actions";
import { formatDate, formatMoney } from "@/lib/format";
import { GuestStayRequests } from "@/components/stays/GuestStayRequests";
import { ReviewEvidencePanel } from "@/components/private/ReviewEvidencePanel";

type Booking = Awaited<ReturnType<typeof getBooking>>;
type Command = Parameters<typeof submitGuestAction>[0]["data"];

function Invoice({ booking }: { booking: Booking }) {
  const content = useRef<HTMLElement>(null);
  const balance = outstanding(booking.totalMinor, booking.currency, booking.payments);
  const money = (amount: number) => formatMoney(amount, booking.currency);
  function print() {
    if (!content.current) return;
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;left:-100vw;top:0;width:800px;height:1000px;border:none";
    frame.title = "Pro forma invoice";
    document.body.appendChild(frame);
    const target = frame.contentWindow;
    if (!target) {
      frame.remove();
      toast.error("Printing unavailable.");
      return;
    }
    target.document.title = `My Urban Staycation — ${booking.reference}`;
    const style = target.document.createElement("style");
    style.textContent = `body{font:15px/1.6 system-ui;color:#102a43;margin:2rem}header{border-top:5px solid #087f78;padding-top:12px;font-weight:bold}h1{font:32px Georgia,serif}table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:8px;border-bottom:1px solid #ddd}td:last-child,th:last-child{text-align:right}footer{margin-top:2rem;font-size:12px}`;
    target.document.head.appendChild(style);
    target.document.body.appendChild(content.current.cloneNode(true));
    target.addEventListener("afterprint", () => frame.remove(), { once: true });
    target.print();
    window.setTimeout(() => frame.remove(), 60000);
  }
  return (
    <>
      <Button variant="outline" onClick={print}>
        Print / save pro forma PDF
      </Button>
      <div hidden>
        <article ref={content}>
          <header>My Urban Staycation · {booking.reference}</header>
          <h1>Pro forma invoice</h1>
          <p>
            {booking.guestName}
            <br />
            {booking.property.name} · {booking.snapshot.units?.join(", ")}
            <br />
            {formatDate(booking.arrival)} to {formatDate(booking.departure)}
          </p>
          <table>
            <thead>
              <tr>
                <th>Agreed charges</th>
                <th>{booking.currency}</th>
              </tr>
            </thead>
            <tbody>
              {booking.snapshot.quote?.lines.map((line) => (
                <tr key={line.key}>
                  <td>{line.label}</td>
                  <td>{money(line.amountMinor)}</td>
                </tr>
              ))}
              <tr>
                <th>Total</th>
                <th>{money(booking.totalMinor)}</th>
              </tr>
            </tbody>
          </table>
          <h2>Payment history</h2>
          {booking.payments.length === 0 ? (
            <p>No payments recorded.</p>
          ) : (
            <table>
              <tbody>
                {booking.payments.map((payment, index) => (
                  <tr key={index}>
                    <td>
                      {payment.kind} · {payment.status} · {payment.provider}
                    </td>
                    <td>{formatMoney(payment.amountMinor, payment.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p>
            <strong>
              {balance === null
                ? "Contact the host to reconcile your balance."
                : `Balance on record: ${money(balance)}`}
            </strong>
          </p>
          <footer>
            As of {new Date(booking.serverNow).toUTCString()}. Not a tax invoice or proof of
            payment. Sandbox payments do not transfer funds.
          </footer>
        </article>
      </div>
    </>
  );
}

export function GuestActions({ booking, verified }: { booking: Booking; verified: boolean }) {
  const cache = useQueryClient();
  const { reference, actions } = booking;
  const submit = useMutation({
    mutationFn: (data: Command) => submitGuestAction({ data }),
    onSuccess: (_, command) =>
      toast.success(
        command.kind === "arrival"
          ? "Arrival reported to the host."
          : "Thank you. Your review is awaiting moderation.",
      ),
    onSettled: () => cache.invalidateQueries({ queryKey: ["booking", reference] }),
    onError: () => toast.error("Unable to submit. Check your booking status and try again."),
  });
  const checkedIn = booking.events.some((event) => event.status === "checked_in");
  const requested = booking.events.some((event) => event.status === "check_in_requested");
  if (!["confirmed", "completed"].includes(booking.status)) return null;
  return (
    <div className="mt-6 space-y-4 rounded-2xl border bg-card p-5 text-sm">
      {booking.status === "confirmed" && (
        <p role="status">
          {checkedIn
            ? "Your host has checked you in."
            : requested
              ? "Arrival received. Your host will confirm check-in."
              : "Your stay is confirmed. See your dates and agreed charges below."}
        </p>
      )}
      {booking.status === "confirmed" && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => {
              const file = new Blob([stayCalendar(booking)], {
                type: "text/calendar;charset=utf-8",
              });
              const url = URL.createObjectURL(file);
              const link = document.createElement("a");
              link.href = url;
              link.download = reference + ".ics";
              link.click();
              setTimeout(() => URL.revokeObjectURL(url), 30000);
            }}
          >
            Add stay to calendar
          </Button>
          {actions.owner && verified && (
            <Button asChild variant="outline">
              <Link to="/account/messages" search={{ reference }}>
                Request a change
              </Link>
            </Button>
          )}
        </div>
      )}
      <details className="rounded-xl bg-secondary p-4 [overflow-wrap:anywhere]">
        <summary className="cursor-pointer font-bold">Guest handbook</summary>
        <p className="mt-3 font-semibold">
          {booking.property.name} · {booking.property.timezone}
        </p>
        <p>
          Arrive from {booking.snapshot.checkInTime} on {formatDate(booking.arrival)}. Leave by{" "}
          {booking.snapshot.checkOutTime} on {formatDate(booking.departure)}.
        </p>
        <h3 className="mt-3 font-sans text-sm font-bold">
          {booking.snapshot.houseRules ? "House rules at booking" : "Current house rules"}
        </h3>
        {(booking.snapshot.houseRules ?? booking.property.houseRules).length ? (
          <ul className="list-disc pl-5">
            {(booking.snapshot.houseRules ?? booking.property.houseRules).map((rule, index) => (
              <li key={index}>{rule}</li>
            ))}
          </ul>
        ) : (
          <p>Check with your host for house rules.</p>
        )}
        {booking.property.accessibility.length > 0 && (
          <p className="mt-3">Accessibility · {booking.property.accessibility.join(", ")}</p>
        )}
        {booking.property.amenities.length > 0 && (
          <p className="mt-3">Current amenities · {booking.property.amenities.join(", ")}</p>
        )}
        <p className="mt-3">
          Contact your host for access instructions. Never post entry codes in public reviews.
        </p>
      </details>
      <Invoice booking={booking} />
      {actions.arrival && verified && (
        <div>
          <p className="mb-2">
            At the property? Tell the host you have arrived. This does not grant entry.
          </p>
          <Button
            disabled={submit.isPending}
            onClick={() => submit.mutate({ kind: "arrival", reference })}
          >
            Request check-in
          </Button>
        </div>
      )}
      {booking.reviewStatus && <p>Review status: {booking.reviewStatus}</p>}
      {booking.reviewId &&
        booking.reviewStatus === "pending" &&
        booking.isBookingOwner &&
        verified && (
          <ReviewEvidencePanel reviewId={booking.reviewId} mode="owner" status="pending" />
        )}
      <GuestStayRequests booking={booking} verified={verified} />
      {actions.review && verified && (
        <form
          className="grid max-w-xl gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            submit.mutate({
              kind: "review",
              reference,
              rating: Number(fields.get("rating")),
              body: String(fields.get("body")),
            });
          }}
        >
          <h2 className="text-xl font-bold">Review your stay</h2>
          <p>
            Your first name and review may appear on this stay after moderation. Please leave out
            contact details.
          </p>
          <label>
            Rating out of five
            <select required name="rating" defaultValue="" className="ml-2 rounded-lg border p-2">
              <option value="">Choose</option>
              {[5, 4, 3, 2, 1].map((score) => (
                <option key={score}>{score}</option>
              ))}
            </select>
          </label>
          <Textarea
            required
            minLength={10}
            maxLength={2000}
            name="body"
            aria-label="Your review"
            placeholder="What would you like other guests to know?"
          />
          <Button disabled={submit.isPending}>Submit review</Button>
        </form>
      )}
    </div>
  );
}
