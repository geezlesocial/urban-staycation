import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  respondToStayRequest,
  submitStayRequest,
  withdrawStayRequest,
  type getBooking,
} from "@/lib/booking.functions";
import {
  formatStayRequestDetails,
  formatStayRequestTimestamp,
  guestStayRequestCommand,
  stayRequestStatusLabel,
  stayRequestEventLabel,
  type GuestStayRequestInput,
  type GuestStayRequestRecord,
} from "@/lib/stay-requests";

type Booking = Awaited<ReturnType<typeof getBooking>>;
const requestLabels = {
  early_check_in: "Early check-in",
  late_check_out: "Late check-out",
  stay_extension: "Extend this stay",
  date_change: "Change reservation dates",
  unit_change: "Request another unit",
  guest_count: "Change guest count",
  additional_services: "Request additional services",
  cancellation_refund: "Cancellation or refund review",
} as const;

export function GuestStayRequests({ booking, verified }: { booking: Booking; verified: boolean }) {
  const cache = useQueryClient();
  const key = useRef<string | null>(null);
  const [kind, setKind] = useState<keyof typeof requestLabels>("early_check_in");
  const submit = useMutation({
    mutationFn: (data: Parameters<typeof submitStayRequest>[0]["data"]) =>
      submitStayRequest({ data }),
    onSuccess: () => {
      key.current = null;
      toast.success("Your request was sent to the property team.");
    },
    onError: (error) => toast.error(error.message || "The request could not be sent."),
    onSettled: () => cache.invalidateQueries({ queryKey: ["booking", booking.reference] }),
  });
  const respond = useMutation({
    mutationFn: (data: Parameters<typeof respondToStayRequest>[0]["data"]) =>
      respondToStayRequest({ data }),
    onSuccess: () => toast.success("Your response was sent."),
    onError: (error) => toast.error(error.message || "The response could not be sent."),
    onSettled: () => cache.invalidateQueries({ queryKey: ["booking", booking.reference] }),
  });
  const withdraw = useMutation({
    mutationFn: (data: Parameters<typeof withdrawStayRequest>[0]["data"]) =>
      withdrawStayRequest({ data }),
    onSuccess: () => toast.success("Your request was withdrawn."),
    onError: (error) => toast.error(error.message || "The request could not be withdrawn."),
    onSettled: () => cache.invalidateQueries({ queryKey: ["booking", booking.reference] }),
  });

  function requestDetails(fields: FormData) {
    const noteValue = String(fields.get("note") ?? "").trim();
    if (kind === "early_check_in" || kind === "late_check_out")
      return { requestedTime: String(fields.get("requestedTime") ?? ""), note: noteValue };
    if (kind === "stay_extension" || kind === "date_change")
      return {
        arrival: String(fields.get("arrival") ?? ""),
        departure: String(fields.get("departure") ?? ""),
        note: noteValue,
      };
    if (kind === "unit_change")
      return { unitIds: fields.getAll("unitId").map(String), note: noteValue };
    if (kind === "guest_count")
      return {
        adults: Number(fields.get("adults")),
        children: Number(fields.get("children")),
        infants: Number(fields.get("infants")),
        note: noteValue,
      };
    if (kind === "cancellation_refund") return { reason: String(fields.get("reason") ?? "") };
    return { serviceIds: fields.getAll("serviceId").map(String), note: noteValue };
  }

  if (!verified || !booking.stayRequestsEnabled || !booking.actions.owner) return null;
  return (
    <section aria-labelledby="stay-request-title" className="space-y-4 border-t pt-4">
      <div>
        <h2 id="stay-request-title" className="text-lg font-bold">
          Stay requests
        </h2>
        <p className="mt-1 text-muted-foreground">
          Requests are reviewed by the property team. Approval does not change the reservation,
          availability, price, payment, or refund until reconciliation is completed separately.
        </p>
      </div>
      {booking.stayRequests.length > 0 && (
        <ol className="space-y-3">
          {booking.stayRequests.map((request) => (
            <StayRequestItem
              key={request.id}
              request={request}
              onRespond={(response) =>
                respond.mutateAsync({
                  requestId: request.id,
                  expectedVersion: request.version,
                  response,
                })
              }
              onWithdraw={() =>
                withdraw.mutateAsync({ requestId: request.id, expectedVersion: request.version })
              }
              units={booking.unitOptions}
              services={booking.serviceOptions}
              timeZone={booking.property.timezone}
              respondPending={respond.isPending}
              withdrawPending={withdraw.isPending}
            />
          ))}
        </ol>
      )}
      {["confirmed", "checked_in"].includes(booking.status) && (
        <form
          className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const details = requestDetails(fields);
            const base = {
              bookingId: booking.id,
              idempotencyKey: key.current ?? crypto.randomUUID(),
              requestType: kind,
              ...details,
            } as GuestStayRequestInput;
            try {
              guestStayRequestCommand.parse(base);
              key.current = base.idempotencyKey;
              submit.mutate(base);
            } catch (error) {
              toast.error(error instanceof Error ? error.message : "Check the request details.");
            }
          }}
        >
          <label className="grid gap-1.5 text-sm font-semibold sm:col-span-2">
            Request type
            <select
              aria-label="Request type"
              className="h-10 rounded-lg border bg-background px-3"
              value={kind}
              onChange={(event) => setKind(event.target.value as keyof typeof requestLabels)}
            >
              {Object.entries(requestLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {(kind === "early_check_in" || kind === "late_check_out") && (
            <label className="grid gap-1.5 text-sm font-semibold">
              Requested local time
              <Input name="requestedTime" type="time" required />
            </label>
          )}
          {(kind === "stay_extension" || kind === "date_change") && (
            <>
              <label className="grid gap-1.5 text-sm font-semibold">
                Arrival date
                <Input name="arrival" type="date" defaultValue={booking.arrival} required />
              </label>
              <label className="grid gap-1.5 text-sm font-semibold">
                Departure date
                <Input name="departure" type="date" defaultValue={booking.departure} required />
              </label>
            </>
          )}
          {kind === "unit_change" && (
            <fieldset className="grid gap-2 sm:col-span-2">
              <legend className="text-sm font-semibold">Requested units</legend>
              {booking.unitOptions.map((unit) => (
                <label key={unit.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="unitId" value={unit.id} />
                  {unit.name} · up to {unit.maxGuests} guests
                </label>
              ))}
              {!booking.unitOptions.length && (
                <p className="text-sm text-muted-foreground">
                  Contact the host to discuss unit options.
                </p>
              )}
            </fieldset>
          )}
          {kind === "additional_services" && (
            <fieldset className="grid gap-2 sm:col-span-2">
              <legend className="text-sm font-semibold">Requested services</legend>
              {booking.serviceOptions.map((service) => (
                <label key={service.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="serviceId" value={service.id} />
                  {service.name} · {service.chargePer.replaceAll("_", " ")}
                </label>
              ))}
              {!booking.serviceOptions.length && (
                <p className="text-sm text-muted-foreground">
                  No bookable services are listed. Contact the host for options.
                </p>
              )}
            </fieldset>
          )}
          {kind === "guest_count" && (
            <>
              <label className="grid gap-1.5 text-sm font-semibold">
                Adults
                <Input
                  name="adults"
                  type="number"
                  min="1"
                  max="20"
                  defaultValue={booking.adults}
                  required
                />
              </label>
              <label className="grid gap-1.5 text-sm font-semibold">
                Children
                <Input
                  name="children"
                  type="number"
                  min="0"
                  max="20"
                  defaultValue={booking.children}
                  required
                />
              </label>
              <label className="grid gap-1.5 text-sm font-semibold">
                Infants
                <Input
                  name="infants"
                  type="number"
                  min="0"
                  max="20"
                  defaultValue={booking.infants}
                  required
                />
              </label>
            </>
          )}
          {kind === "cancellation_refund" ? (
            <label className="grid gap-1.5 text-sm font-semibold sm:col-span-2">
              Reason for review
              <Textarea name="reason" minLength={10} maxLength={1000} required />
            </label>
          ) : (
            <label className="grid gap-1.5 text-sm font-semibold sm:col-span-2">
              Additional details (optional)
              <Textarea name="note" maxLength={1000} />
            </label>
          )}
          <Button
            type="submit"
            disabled={submit.isPending}
            className="sm:col-span-2 sm:justify-self-start"
          >
            {submit.isPending ? "Sending request…" : "Send request for review"}
          </Button>
        </form>
      )}
    </section>
  );
}

function StayRequestItem({
  request,
  onRespond,
  onWithdraw,
  units,
  services,
  timeZone,
  respondPending,
  withdrawPending,
}: {
  request: GuestStayRequestRecord;
  onRespond: (response: string) => Promise<unknown>;
  onWithdraw: () => Promise<unknown>;
  units: Array<{ id: string; name: string; maxGuests: number }>;
  services: Array<{ id: string; name: string; priceMinor: number; chargePer: string }>;
  timeZone: string;
  respondPending: boolean;
  withdrawPending: boolean;
}) {
  const [response, setResponse] = useState("");
  const details = formatStayRequestDetails(request.details, { units, services });
  return (
    <li className="rounded-xl bg-secondary p-4">
      <p className="font-semibold">{requestLabels[request.request_type]}</p>
      <p className="mt-1">{stayRequestStatusLabel[request.status]}</p>
      <dl className="mt-3 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
        {details.map(({ label, value }) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      {request.history.length > 0 && (
        <ol aria-label="Request activity" className="mt-4 space-y-3 border-l-2 border-border pl-4">
          {request.history.map((event) => (
            <li key={`${event.request_version}-${event.created_at}`} className="text-sm">
              <p className="font-medium">{stayRequestEventLabel(event)}</p>
              {event.message && <p className="mt-1 text-muted-foreground">{event.message}</p>}
              <time
                className="mt-1 block text-xs text-muted-foreground"
                dateTime={event.created_at}
              >
                {formatStayRequestTimestamp(event.created_at, timeZone)}
              </time>
            </li>
          ))}
        </ol>
      )}
      {request.applicant_response &&
        !request.history.some((event) => event.message === request.applicant_response) && (
          <p className="mt-2">Your response: {request.applicant_response}</p>
        )}
      {request.review_message &&
        !request.history.some((event) => event.message === request.review_message) && (
          <p className="mt-2">Property team: {request.review_message}</p>
        )}
      {request.status === "information_requested" && (
        <form
          className="mt-3 grid gap-2"
          onSubmit={async (event) => {
            event.preventDefault();
            try {
              await onRespond(response);
              setResponse("");
            } catch {
              // Preserve the response text if the versioned update fails.
            }
          }}
        >
          <label className="grid gap-1.5 text-sm font-semibold">
            Reply to the property team
            <Textarea
              value={response}
              onChange={(event) => setResponse(event.target.value)}
              minLength={10}
              maxLength={2000}
              required
              disabled={respondPending}
            />
          </label>
          <Button type="submit" variant="outline" disabled={respondPending}>
            {respondPending ? "Sending response…" : "Send response"}
          </Button>
        </form>
      )}
      {["submitted", "information_requested"].includes(request.status) && (
        <Button
          className="mt-3"
          variant="outline"
          disabled={withdrawPending}
          onClick={async () => {
            try {
              await onWithdraw();
            } catch {
              // Keep the request visible; the mutation reports a safe error.
            }
          }}
        >
          {withdrawPending ? "Withdrawing…" : "Withdraw request"}
        </Button>
      )}
    </li>
  );
}
