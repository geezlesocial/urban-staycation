import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/account/wishlist")({
  head: () => ({
    meta: [
      { title: "Your wishlist — My Urban Staycation" },
      { name: "description", content: "Stays you have saved." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Wishlist,
});

function Wishlist() {
  const { userId } = Route.useRouteContext();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["wishlist", userId, "list"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("wishlists")
        .select("property_id,property:properties(slug,name,tagline,cover_image)")
        .eq("user_id", userId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  return (
    <div className="container-page py-10 pb-28">
      <p className="eyebrow">Your account</p>
      <h1 className="mt-2 text-4xl font-semibold">Wishlist</h1>
      {q.isPending ? (
        <p className="mt-8 text-muted-foreground">Loading your wishlist…</p>
      ) : q.isError ? (
        <p role="alert" className="mt-8 text-destructive">
          Your wishlist could not be loaded.
        </p>
      ) : q.data.length === 0 ? (
        <div className="mt-8 rounded-2xl bg-card p-12 text-center shadow-soft">
          <h2 className="text-2xl font-semibold">Nothing saved yet</h2>
          <p className="mt-2 text-muted-foreground">Tap Save on any stay to keep it here.</p>
          <Button asChild className="mt-6 rounded-full">
            <Link to="/search">Browse stays</Link>
          </Button>
        </div>
      ) : (
        <ul className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {q.data.map((w) => (
            <li key={w.property_id} className="overflow-hidden rounded-2xl bg-card shadow-soft">
              {w.property.cover_image && (
                <img
                  src={w.property.cover_image}
                  alt=""
                  loading="lazy"
                  className="aspect-[4/3] w-full object-cover"
                />
              )}
              <div className="p-5">
                <h2 className="text-xl font-semibold">
                  <Link
                    to="/stays/$slug"
                    params={{ slug: w.property.slug }}
                    className="hover:underline"
                  >
                    {w.property.name}
                  </Link>
                </h2>
                <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                  {w.property.tagline}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-4"
                  onClick={async () => {
                    const { error } = await supabase
                      .from("wishlists")
                      .delete()
                      .eq("property_id", w.property_id)
                      .eq("user_id", userId);
                    if (error) return void toast.error("Could not remove that stay.");
                    void qc.invalidateQueries({ queryKey: ["wishlist"] });
                  }}
                >
                  Remove
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
