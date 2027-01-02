import { bookingText } from "@/lib/notices";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { OperationalAttachments } from "@/components/private/OperationalAttachments";
import { supabase } from "@/integrations/supabase/client";
import { formatDate, formatMoney, label, STATUS_LABELS } from "@/lib/format";
import {
  BOOKING_HISTORY_FILTERS,
  bookingHistoryCriteria,
  formatBookingHistoryTime,
  latestBookingHistoryEvent,
  propertyLocalDate,
  type BookingHistoryFilter,
} from "@/lib/booking-history";
import {
  guestUnitOperationsReady,
  readGuestUnitOperations,
  type GuestUnitServiceRequest,
} from "@/lib/unit-guest-operations";
import { sendUnitServiceRequest } from "@/lib/unit-guest-operations.functions";
import type { UnitServiceRequestSubmission } from "@/lib/unit-guest-operations.functions";

export const Route = createFileRoute("/_authenticated/account/bookings")({
  head: () => ({
    meta: [
      { title: "Your bookings — My Urban Staycation" },
      { name: "description", content: "Upcoming and past stays." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Bookings,
});

function Bookings() {
  const { userId } = Route.useRouteContext();
  const cache = useQueryClient();
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<BookingHistoryFilter>("all");
  const size = 20;
  const q = useQuery({
    queryKey: ["my-bookings", userId, filter, page],
    refetchInterval: 30000,
    gcTime: 0,
    queryFn: async () => {
      const propertyDates = new Map<string, string>();
      if (filter === "upcoming" || filter === "active") {
        const statuses =
          filter === "upcoming"
            ? ["hold", "pending_request", "awaiting_payment", "confirmed"]
            : ["confirmed", "checked_in"];
        const { data: references, error: referencesError } = await supabase
          .from("bookings")
          .select("property_id")
          .eq("user_id", userId)
          .in("status", statuses);
        if (referencesError) throw referencesError;
        const propertyIds = [...new Set((references ?? []).map((item) => item.property_id))];
        if (!propertyIds.length) return [];
        const { data: properties, error: propertiesError } = await supabase
          .from("properties")
          .select("id,timezone")
          .in("id", propertyIds);
        if (propertiesError) throw propertiesError;
        const timeZones = new Map(
          (properties ?? []).map((property) => [property.id, property.timezone]),
        );
        const now = new Date();
        for (const propertyId of propertyIds)
          propertyDates.set(propertyId, propertyLocalDate(now, timeZones.get(propertyId)));
      }
      const criteria = bookingHistoryCriteria(filter, propertyDates);
      if ((filter === "upcoming" || filter === "active") && !criteria.propertyDateFilter) return [];
      let query = supabase
        .from("bookings")
        .select(
          "id,reference,status,arrival,departure,total_minor,currency,property:properties(name,check_in_time,check_out_time,timezone),booking_events(to_status,created_at),booking_units(unit_id,unit_name)",
        )
        .eq("user_id", userId)
        .order("arrival", { ascending: filter === "upcoming" || filter === "active" })
        .order("id");
      if (criteria.statuses) query = query.in("status", [...criteria.statuses]);
      if (criteria.propertyDateFilter) query = query.or(criteria.propertyDateFilter);
      const { data, error } = await query.range(page * size, (page + 1) * size);
      if (error) throw error;
      const rows = data ?? [];
      const publicUnitMedia = new Map<string, { url: string; alt: string }[]>();
      const galleryRpc = supabase as unknown as {
        rpc: (
          name: string,
          args: Record<string, unknown>,
        ) => Promise<{ data: unknown; error: { message?: string } | null }>;
      };
      await Promise.all(
        [
          ...new Set(rows.flatMap((booking) => booking.booking_units.map((unit) => unit.unit_id))),
        ].map(async (unitId) => {
          try {
            const result = await galleryRpc.rpc("unit_gallery_items", { p_unit: unitId });
            if (result.error || !Array.isArray(result.data)) return;
            const images = result.data.flatMap((entry): { url: string; alt: string }[] => {
              if (!entry || typeof entry !== "object") return [];
              const item = entry as Record<string, unknown>;
              return typeof item["public_url"] === "string" && typeof item["alt_text"] === "string"
                ? [{ url: item["public_url"], alt: item["alt_text"] }]
                : [];
            });
            publicUnitMedia.set(unitId, images);
          } catch {
            // Unit media is an optional managed contract; booking history remains usable if absent.
          }
        }),
      );
      const operations = await readGuestUnitOperations(rows);
      const requestsByBooking = new Map<string, GuestUnitServiceRequest[]>();
      for (const request of operations.requests) {
        const requests = requestsByBooking.get(request.booking_id) ?? [];
        requests.push(request);
        requestsByBooking.set(request.booking_id, requests);
      }
      return rows.map((booking) => ({
        ...booking,
        unitMedia: Object.fromEntries(
          booking.booking_units.map((unit) => [
            unit.unit_id,
            publicUnitMedia.get(unit.unit_id) ?? [],
          ]),
        ),
        unitReadiness: operations.readinessByBooking[booking.id] ?? null,
        serviceRequests: requestsByBooking.get(booking.id) ?? [],
      }));
    },
  });
  const submitRequest = useMutation({
    mutationFn: (data: UnitServiceRequestSubmission) => sendUnitServiceRequest({ data }),
    onSuccess: () => toast.success("Your service request was sent to the property team."),
    onError: (error) => toast.error(error.message || "Your request could not be saved."),
    onSettled: () => cache.invalidateQueries({ queryKey: ["my-bookings", userId] }),
  });
  const previous = useRef(new Map<string, string>());
  useEffect(() => {
    if (!q.data) return;
    for (const item of q.data) {
      const key = userId + ":" + item.reference;
      const before = previous.current.get(key);
      if (before && before !== item.status)
        toast.info(bookingText(item.status), { description: item.reference, id: key });
      previous.current.set(key, item.status);
    }
  }, [q.data, userId]);
  return (
    <div className="container-page py-10 pb-28">
      <p className="eyebrow">Your account</p>
      <h1 className="mt-2 text-4xl font-semibold">Bookings</h1>
      <div className="mt-6 flex flex-wrap gap-2" role="group" aria-label="Filter bookings">
        {BOOKING_HISTORY_FILTERS.map((option) => (
          <Button
            key={option.id}
            type="button"
            variant={filter === option.id ? "default" : "outline"}
            aria-pressed={filter === option.id}
            onClick={() => {
              setFilter(option.id);
              setPage(0);
            }}
          >
            {option.label}
          </Button>
        ))}
      </div>
      {q.isPending ? (
        <p className="mt-8 text-muted-foreground">Loading your bookings…</p>
      ) : q.isError ? (
        <p role="alert" className="mt-8 text-destructive">
          Your bookings could not be loaded.{" "}
          <button className="underline" onClick={() => void q.refetch()}>
            Try again
          </button>
        </p>
      ) : q.data.length === 0 ? (
        <div className="mt-8 rounded-2xl bg-card p-12 text-center shadow-soft">
          <h2 className="text-2xl font-semibold">
            {filter === "all" ? "No bookings yet" : `No ${filter} bookings`}
          </h2>
          <p className="mt-2 text-muted-foreground">
            {filter === "all"
              ? "Stays you book while signed in appear here."
              : "Try another booking filter to see a different part of your stay history."}
          </p>
          {filter === "all" && (
            <Button asChild className="mt-6 rounded-full">
              <Link to="/search">Find a stay</Link>
            </Button>
          )}
          {page > 0 && (
            <Button className="mt-6" variant="outline" onClick={() => setPage(page - 1)}>
              Previous page
            </Button>
          )}
        </div>
      ) : (
        <>
          <ul className="mt-8 grid gap-4">
            {q.data.slice(0, size).map((b) => {
              const latestEvent = latestBookingHistoryEvent(b.booking_events);
              return (
                <li
                  key={b.reference}
                  className="relative flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-5"
                >
                  <div className="min-w-0">
                    <h2 className="truncate font-sans text-base font-bold">
                      <Link
                        to="/booking/$reference"
                        params={{ reference: b.reference }}
                        className="after:absolute after:inset-0"
                      >
                        {b.property?.name ?? "Your stay"}
                      </Link>
                    </h2>
                    <p className="text-sm text-muted-foreground">
                      {formatDate(b.arrival)} to {formatDate(b.departure)}
                    </p>
                    {(b.status === "confirmed" || b.status === "checked_in") && b.property && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Check-in {b.property.check_in_time.slice(0, 5)} · Check-out{" "}
                        {b.property.check_out_time.slice(0, 5)} · property local time
                      </p>
                    )}
                    <p className="mt-1 text-xs font-semibold text-primary">
                      {label(STATUS_LABELS, b.status)} · {b.reference}
                    </p>
                    {latestEvent && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        Latest stay update: {bookingText(latestEvent.to_status)}
                        <span aria-hidden="true"> · </span>
                        <time dateTime={latestEvent.created_at}>
                          {formatBookingHistoryTime(latestEvent.created_at, b.property?.timezone)}
                        </time>
                      </p>
                    )}
                    {b.booking_units.map((unit) => {
                      const photos = b.unitMedia[unit.unit_id] ?? [];
                      const photo = photos[0];
                      return photo ? (
                        <figure key={unit.unit_id} className="mt-3 flex items-center gap-2">
                          <img
                            src={photo.url}
                            alt={photo.alt}
                            loading="lazy"
                            className="h-14 w-20 rounded-lg object-cover"
                          />
                          <figcaption className="text-xs text-muted-foreground">
                            Published photo of {unit.unit_name}
                          </figcaption>
                        </figure>
                      ) : null;
                    })}
                    {guestUnitOperationsReady() && b.unitReadiness && (
                      <p className="mt-2 text-sm" aria-label="Stay readiness">
                        {b.unitReadiness.readiness === "ready"
                          ? "Stay readiness: ready for check-in"
                          : b.unitReadiness.readiness === "occupied"
                            ? "Stay readiness: checked in"
                            : b.unitReadiness.readiness === "preparing"
                              ? "Stay readiness: your unit is being prepared"
                              : b.unitReadiness.readiness === "post_stay"
                                ? "Stay readiness: stay completed"
                                : "Stay readiness is not available"}
                      </p>
                    )}
                  </div>
                  <p className="text-lg font-extrabold">{formatMoney(b.total_minor, b.currency)}</p>
                  {guestUnitOperationsReady() &&
                    ["confirmed", "checked_in"].includes(b.status) &&
                    b.booking_units.length > 0 && (
                      <div className="relative z-10 w-full space-y-3 border-t pt-3">
                        <h3 className="font-semibold">Stay service requests</h3>
                        {b.serviceRequests.map((request) => (
                          <article
                            className="rounded-lg border bg-background p-3 text-sm"
                            key={request.id}
                          >
                            <p className="font-medium">
                              {request.request_type.replaceAll("_", " ")} ·{" "}
                              {request.status.replaceAll("_", " ")}
                            </p>
                            <p className="text-muted-foreground">{request.description}</p>
                            {request.history.length > 0 && (
                              <details className="mt-2">
                                <summary className="cursor-pointer text-xs font-semibold">
                                  Request updates ({request.history.length})
                                </summary>
                                <ol className="mt-2 space-y-1 text-xs text-muted-foreground">
                                  {request.history.map((event, index) => (
                                    <li key={`${request.id}:${event.created_at}:${index}`}>
                                      {event.action.replaceAll("_", " ")} ·{" "}
                                      {event.status.replaceAll("_", " ")} ·{" "}
                                      {new Date(event.created_at).toLocaleString()}
                                    </li>
                                  ))}
                                </ol>
                              </details>
                            )}
                            <OperationalAttachments
                              contextKind="guest_service_request"
                              contextId={request.id}
                              allowChanges={["open", "acknowledged"].includes(request.status)}
                            />
                          </article>
                        ))}
                        {b.booking_units.map((unit) => (
                          <form
                            className="grid gap-2 rounded-xl bg-secondary/50 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] sm:items-end"
                            key={unit.unit_id}
                            onSubmit={(event) => {
                              event.preventDefault();
                              const form = new FormData(event.currentTarget);
                              const description = String(
                                form.get("serviceDescription") ?? "",
                              ).trim();
                              if (!description) {
                                toast.error("Describe what you need help with.");
                                return;
                              }
                              submitRequest.mutate({
                                bookingId: b.id,
                                unitId: unit.unit_id,
                                type: String(form.get("serviceType")) as
                                  "maintenance" | "housekeeping" | "amenity" | "other",
                                description,
                                idempotencyKey: crypto.randomUUID(),
                              });
                              event.currentTarget.reset();
                            }}
                          >
                            <label className="grid gap-1 text-sm">
                              <span>Request type for {unit.unit_name}</span>
                              <select
                                className="h-10 rounded-md border bg-background px-3"
                                name="serviceType"
                              >
                                <option value="maintenance">Maintenance</option>
                                <option value="housekeeping">Housekeeping</option>
                                <option value="amenity">Amenity or service</option>
                                <option value="other">Other</option>
                              </select>
                            </label>
                            <label className="grid gap-1 text-sm">
                              <span>What do you need?</span>
                              <textarea
                                className="min-h-10 rounded-md border bg-background px-3 py-2"
                                name="serviceDescription"
                                maxLength={1200}
                                required
                              />
                            </label>
                            <Button type="submit" disabled={submitRequest.isPending}>
                              Send request
                            </Button>
                          </form>
                        ))}
                      </div>
                    )}
                </li>
              );
            })}
          </ul>
          {(page > 0 || q.data.length > size) && (
            <nav aria-label="Booking history" className="mt-4 flex flex-wrap items-center gap-3">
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
