import { bookingText } from "@/lib/notices";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useRef, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { formatDate, formatMoney, label, STATUS_LABELS } from "@/lib/format";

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
  const [page, setPage] = useState(0);
  const size = 20;
  const q = useQuery({
    queryKey: ["my-bookings", userId, page],
    refetchInterval: 30000,
    gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("bookings")
        .select("reference,status,arrival,departure,total_minor,currency,property:properties(name)")
        .eq("user_id", userId)
        .order("arrival", { ascending: false })
        .order("id")
        .range(page * size, (page + 1) * size);
      if (error) throw error;
      return data;
    },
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
      {q.isPending ? (
        <p className="mt-8 text-muted-foreground">Loading your bookings…</p>
      ) : q.isError ? (
        <p role="alert" className="mt-8 text-destructive">
          Your bookings could not be loaded.{" "}
          <button className="underline" onClick={() => void q.refetch()}>
            Try again
          </button>
        </p>
      ) : !page && q.data.length === 0 ? (
        <div className="mt-8 rounded-2xl bg-card p-12 text-center shadow-soft">
          <h2 className="text-2xl font-semibold">No bookings yet</h2>
          <p className="mt-2 text-muted-foreground">Stays you book while signed in appear here.</p>
          <Button asChild className="mt-6 rounded-full">
            <Link to="/search">Find a stay</Link>
          </Button>
        </div>
      ) : (
        <>
          <ul className="mt-8 grid gap-4">
            {q.data.slice(0, size).map((b) => (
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
                  <p className="mt-1 text-xs font-semibold text-primary">
                    {label(STATUS_LABELS, b.status)} · {b.reference}
                  </p>
                </div>
                <p className="text-lg font-extrabold">{formatMoney(b.total_minor, b.currency)}</p>
              </li>
            ))}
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
