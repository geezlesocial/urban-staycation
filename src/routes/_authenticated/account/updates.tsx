import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { formatDate } from "@/lib/format";
import { customerStayUpdates } from "@/lib/stay-updates";

export const Route = createFileRoute("/_authenticated/account/updates")({
  head: () => ({
    meta: [
      { title: "Stay activity — My Urban Staycation" },
      { name: "description", content: "Review recorded updates for your bookings." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: StayUpdatesPage,
});

function StayUpdatesPage() {
  const { userId } = Route.useRouteContext();
  const query = useQuery({
    queryKey: ["my-stay-updates", userId],
    refetchInterval: 30000,
    gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("bookings")
        .select("reference,arrival,departure,booking_events(id,to_status,created_at)")
        .eq("user_id", userId)
        .order("updated_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return customerStayUpdates(data ?? []);
    },
  });

  return (
    <div className="container-page max-w-4xl py-10 pb-28">
      <p className="eyebrow">Your account</p>
      <h1 className="mt-2 text-4xl font-semibold">Stay activity</h1>
      <p className="mt-3 max-w-2xl text-sm text-muted-foreground">
        Booking and check-in updates recorded for your stays. This page refreshes automatically.
      </p>
      {query.isPending ? (
        <p className="mt-8 text-muted-foreground">Loading your stay activity…</p>
      ) : query.isError ? (
        <p role="alert" className="mt-8 text-destructive">
          Stay activity could not be loaded. Check your connection and try again.{" "}
          <button className="underline" onClick={() => void query.refetch()}>
            Try again
          </button>
        </p>
      ) : query.data.length === 0 ? (
        <section className="mt-8 rounded-2xl bg-card p-10 text-center shadow-soft">
          <h2 className="text-2xl font-semibold">No stay updates yet</h2>
          <p className="mt-2 text-muted-foreground">
            Updates appear here after a booking or check-in status is recorded.
          </p>
          <Button asChild className="mt-6 rounded-full">
            <Link to="/account/bookings">View bookings</Link>
          </Button>
        </section>
      ) : (
        <ol className="mt-8 space-y-3">
          {query.data.map((update) => (
            <li
              key={update.id}
              className="rounded-2xl border border-border bg-card p-5 shadow-soft"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-semibold">{update.title}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Stay {formatDate(update.arrival)} to {formatDate(update.departure)}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {new Intl.DateTimeFormat(undefined, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(new Date(update.createdAt))}
                  </p>
                </div>
                <Button asChild variant="outline" size="sm">
                  <Link to="/booking/$reference" params={{ reference: update.reference }}>
                    Booking {update.reference}
                  </Link>
                </Button>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
