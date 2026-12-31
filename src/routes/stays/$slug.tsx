import { useState } from "react";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import {
  Accessibility,
  BedDouble,
  Check,
  Clock,
  Film,
  Heart,
  MapPin,
  Share2,
  Star,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "@/components/ui/carousel";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { BookingPanel, type Stay } from "@/components/stays/BookingPanel";
import { Rating, StayCard } from "@/components/stays/StayCard";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { ACCESS_LABELS, AMENITY_LABELS, CANCELLATION, formatDate, label } from "@/lib/format";
import { stayQuery } from "@/lib/queries";
import { compact, parseStaySearch, type StaySearch } from "@/lib/search-params";
import { DisplayMoney } from "@/components/currency/DisplayMoney";
import { propertyMedia } from "@/lib/property-media";
import { PropertyMedia } from "@/components/stays/PropertyMedia";
import { VideoPlayer } from "@/components/media/VideoPlayer";

export const Route = createFileRoute("/stays/$slug")({
  validateSearch: parseStaySearch,
  loader: async ({ context, params }) => {
    const stay = await context.queryClient.ensureQueryData(stayQuery(params.slug));
    if (!stay) throw notFound();
    return { name: stay.name, tagline: stay.tagline, destination: stay.destination.name };
  },
  head: ({ loaderData }) => {
    const title = loaderData
      ? `${loaderData.name}, ${loaderData.destination} — My Urban Staycation`
      : "Stay — My Urban Staycation";
    const description = loaderData?.tagline ?? "A city stay you can book directly.";
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary_large_image" },
        ...(loaderData ? [] : [{ name: "robots", content: "noindex" }]),
      ],
    };
  },
  component: StayPage,
  errorComponent: () => (
    <div className="container-page py-32 text-center">
      <h1 className="text-3xl">This stay could not be loaded</h1>
      <p className="mt-3 text-muted-foreground">Please refresh the page in a moment.</p>
    </div>
  ),
  notFoundComponent: () => (
    <div className="container-page py-32 text-center">
      <h1 className="text-3xl">We could not find that stay</h1>
      <p className="mt-3 text-muted-foreground">It may have been unpublished.</p>
      <Button asChild className="mt-6 rounded-full">
        <Link to="/search">Browse all stays</Link>
      </Button>
    </div>
  ),
});

function Gallery({ stay }: { stay: Stay }) {
  const [open, setOpen] = useState<number | null>(null);
  const mediaItems = [
    ...stay.images.map((image) => ({ kind: "image" as const, url: image.url, alt: image.alt })),
    ...stay.videos.map((video) => ({
      kind: "video" as const,
      assetId: video.assetId,
      src: video.src,
      poster: video.poster,
      alt: video.title || video.description || `${stay.name} property video`,
      captions: video.captions,
      mutedAutoplay: video.mutedAutoplay,
      durationMs: video.durationMs,
    })),
  ];
  return (
    <>
      <div
        className="flex snap-x snap-mandatory gap-2 overflow-x-auto rounded-2xl md:grid md:h-[30rem] md:grid-cols-4 md:grid-rows-2 md:overflow-hidden"
        aria-label="Photos and videos"
      >
        {mediaItems.slice(0, 5).map((item, i) =>
          item.kind === "image" ? (
            <button
              key={item.url}
              type="button"
              onClick={() => setOpen(i)}
              aria-label={`Open photo ${i + 1} of ${mediaItems.length}: ${item.alt}`}
              className={`relative aspect-[4/3] w-[86%] shrink-0 snap-center overflow-hidden bg-muted md:aspect-auto md:w-auto ${i === 0 ? "md:col-span-2 md:row-span-2" : ""}`}
            >
              <PropertyMedia
                src={item.url}
                alt={item.alt}
                loading={i === 0 ? "eager" : "lazy"}
                className="h-full w-full object-cover transition-transform duration-500 hover:scale-105"
              />
            </button>
          ) : (
            <div
              key={item.assetId}
              className={`relative aspect-video w-[86%] shrink-0 snap-center overflow-hidden rounded-xl bg-muted md:aspect-auto md:w-auto ${i === 0 ? "md:col-span-2 md:row-span-2" : ""}`}
            >
              <button
                type="button"
                onClick={() => setOpen(i)}
                aria-label={`Play ${item.alt}`}
                className="relative h-full min-h-32 w-full bg-navy text-left"
              >
                {item.poster ? (
                  <img
                    src={item.poster}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="absolute inset-0 grid place-items-center text-white">
                    <Film aria-hidden="true" />
                  </span>
                )}
                <span className="absolute bottom-2 left-2 rounded bg-navy/85 px-2 py-1 text-xs text-white">
                  Video
                </span>
              </button>
            </div>
          ),
        )}
      </div>
      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-w-5xl border-0 bg-navy p-2 text-navy-foreground sm:p-4">
          <DialogTitle className="sr-only">Photos and videos of {stay.name}</DialogTitle>
          <DialogDescription className="sr-only">
            Use the arrows or keyboard controls to move between listing media.
          </DialogDescription>
          <Carousel opts={{ startIndex: open ?? 0, loop: true }} className="mx-auto w-full">
            <CarouselContent>
              {mediaItems.map((item) => (
                <CarouselItem key={item.kind === "image" ? item.url : item.assetId}>
                  {item.kind === "image" ? (
                    <figure>
                      <PropertyMedia
                        src={item.url}
                        alt={item.alt}
                        className="max-h-[78vh] w-full rounded-lg object-contain"
                      />
                      <figcaption className="mt-2 text-center text-sm opacity-80">
                        {item.alt}
                      </figcaption>
                    </figure>
                  ) : (
                    <VideoPlayer
                      src={item.src}
                      poster={item.poster}
                      alt={item.alt}
                      captions={item.captions}
                      mutedAutoplay={item.mutedAutoplay}
                      className="max-h-[78vh]"
                    />
                  )}
                </CarouselItem>
              ))}
            </CarouselContent>
            <CarouselPrevious className="left-2 text-foreground" />
            <CarouselNext className="right-2 text-foreground" />
          </Carousel>
        </DialogContent>
      </Dialog>
    </>
  );
}

function UnitGallery({
  unit,
  propertyCover,
}: {
  unit: Stay["units"][number];
  propertyCover: string | null;
}) {
  const [open, setOpen] = useState(false);
  const hasUnitMedia = unit.gallery.length > 0 || unit.videos.length > 0;
  const images = hasUnitMedia
    ? unit.gallery.map((image) => ({ kind: "image" as const, ...image }))
    : propertyCover
      ? [
          {
            kind: "image" as const,
            url: propertyCover,
            alt: `${unit.name} — property-level photo`,
            title: "Property photo",
          },
        ]
      : [];
  const mediaItems = [
    ...images,
    ...unit.videos.map((video) => ({
      kind: "video" as const,
      assetId: video.assetId,
      src: video.src,
      poster: video.poster,
      alt: video.title || video.description || `${unit.name} video`,
      captions: video.captions,
      mutedAutoplay: video.mutedAutoplay,
    })),
  ];
  const cover = unit.coverImage
    ? mediaItems.find((item) => item.kind === "image" && item.url === unit.coverImage)
    : mediaItems[0];
  if (!cover)
    return (
      <p className="mt-3 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
        No unit photos are published.
      </p>
    );
  return (
    <>
      <button
        type="button"
        className="mt-3 grid w-full gap-1 text-left"
        onClick={() => setOpen(true)}
        aria-label={`Open ${hasUnitMedia ? "unit gallery" : "property-level fallback photo"} for ${unit.name}`}
      >
        {cover.kind === "image" ? (
          <PropertyMedia
            src={cover.url}
            alt={cover.alt}
            loading="lazy"
            className="aspect-[16/9] w-full rounded-xl object-cover"
          />
        ) : (
          <span className="relative grid aspect-[16/9] w-full place-items-center overflow-hidden rounded-xl bg-navy text-white">
            {cover.poster && (
              <img
                src={cover.poster}
                alt=""
                loading="lazy"
                className="absolute inset-0 h-full w-full object-cover"
              />
            )}
            <Film className="relative z-10 h-8 w-8" aria-hidden="true" />
          </span>
        )}
        <span className="text-xs text-muted-foreground">
          {hasUnitMedia
            ? `${unit.gallery.length} unit photo${unit.gallery.length === 1 ? "" : "s"}${unit.videos.length ? ` · ${unit.videos.length} video${unit.videos.length === 1 ? "" : "s"}` : ""}`
            : "Property-level photo · not a unit-specific image"}
        </span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-5xl border-0 bg-navy p-2 text-navy-foreground sm:p-4">
          <DialogTitle>
            {hasUnitMedia ? `${unit.name} gallery` : `${unit.name} · property-level fallback`}
          </DialogTitle>
          <DialogDescription>
            {hasUnitMedia
              ? "Published images and videos attached to this active unit."
              : "This image belongs to the property, not specifically to this unit."}
          </DialogDescription>
          <Carousel opts={{ loop: mediaItems.length > 1 }} className="mx-auto w-full">
            <CarouselContent>
              {mediaItems.map((item) => (
                <CarouselItem key={item.kind === "image" ? item.url : item.assetId}>
                  {item.kind === "image" ? (
                    <figure>
                      <PropertyMedia
                        src={item.url}
                        alt={item.alt}
                        className="max-h-[75vh] w-full rounded-lg object-contain"
                      />
                      <figcaption className="mt-2 text-center text-sm">{item.alt}</figcaption>
                    </figure>
                  ) : (
                    <VideoPlayer
                      src={item.src}
                      poster={item.poster}
                      alt={item.alt}
                      captions={item.captions}
                      mutedAutoplay={item.mutedAutoplay}
                    />
                  )}
                </CarouselItem>
              ))}
            </CarouselContent>
            {mediaItems.length > 1 && (
              <>
                <CarouselPrevious className="left-2 text-foreground" />
                <CarouselNext className="right-2 text-foreground" />
              </>
            )}
          </Carousel>
        </DialogContent>
      </Dialog>
    </>
  );
}

function SaveButton({ propertyId }: { propertyId: string }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const key = ["wishlist", user?.id, propertyId];
  const { data: saved } = useQuery({
    queryKey: key,
    enabled: Boolean(user),
    queryFn: async () => {
      const { data } = await supabase
        .from("wishlists")
        .select("property_id")
        .eq("property_id", propertyId)
        .maybeSingle();
      return Boolean(data);
    },
  });
  if (!user)
    return (
      <Button asChild variant="outline" className="rounded-full">
        <Link to="/auth">
          <Heart aria-hidden="true" /> Sign in to save
        </Link>
      </Button>
    );
  return (
    <Button
      variant="outline"
      className="rounded-full"
      aria-pressed={saved === true}
      onClick={async () => {
        const { error } = saved
          ? await supabase
              .from("wishlists")
              .delete()
              .eq("property_id", propertyId)
              .eq("user_id", user.id)
          : await supabase.from("wishlists").insert({ property_id: propertyId, user_id: user.id });
        if (error) return void toast.error("Your wishlist could not be updated.");
        toast.success(saved ? "Removed from your wishlist" : "Saved to your wishlist");
        void qc.invalidateQueries({ queryKey: ["wishlist"] });
      }}
    >
      <Heart className={saved ? "fill-primary text-primary" : ""} aria-hidden="true" />{" "}
      {saved ? "Saved" : "Save"}
    </Button>
  );
}

function StayPage() {
  const { slug } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data } = useSuspenseQuery(stayQuery(slug));
  if (!data) return null;
  const stay = data;
  const onSearch = (patch: { [K in keyof StaySearch]?: StaySearch[K] | undefined }) =>
    void navigate({
      to: ".",
      search: (prev) => compact<StaySearch>({ ...prev, ...patch }),
      replace: true,
      resetScroll: false,
    });
  const policy = CANCELLATION[stay.cancellationPolicy];
  const share = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) await navigator.share({ title: stay.name, url });
      else {
        await navigator.clipboard.writeText(url);
        toast.success("Link copied");
      }
    } catch {
      /* share sheet dismissed */
    }
  };

  return (
    <div className="container-page py-8 pb-28 lg:pb-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">
            {stay.propertyType} · {stay.neighbourhood ? `${stay.neighbourhood}, ` : ""}
            {stay.destination.name}
          </p>
          <h1 className="mt-2 text-4xl font-semibold md:text-5xl">{stay.name}</h1>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <Rating value={stay.ratingAvg} count={stay.ratingCount} />
            {stay.instantBook && (
              <span className="inline-flex items-center gap-1 font-semibold">
                <Zap className="h-4 w-4 text-primary" aria-hidden="true" />
                Instant book
              </span>
            )}
            {stay.isDemo && (
              <span className="rounded-full bg-navy px-2.5 py-0.5 text-xs font-bold text-navy-foreground">
                Sample listing
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <SaveButton propertyId={stay.id} />
          <Button asChild variant="outline" className="rounded-full">
            <Link to="/account/messages" search={{ property: stay.name }}>
              Ask about this stay
            </Link>
          </Button>
          <Button variant="outline" className="rounded-full" onClick={() => void share()}>
            <Share2 aria-hidden="true" /> Share
          </Button>
        </div>
      </div>
      <Gallery stay={stay} />

      <div className="mt-10 grid gap-12 lg:grid-cols-[1fr_24rem]">
        <div className="min-w-0 space-y-12">
          <section aria-label="About this stay">
            {stay.tagline && (
              <p className="font-display text-2xl italic text-primary">{stay.tagline}</p>
            )}
            <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground">
              {stay.description}
            </p>
          </section>

          <section aria-labelledby="units-title">
            <h2 id="units-title" className="text-2xl font-semibold">
              Where you will sleep
            </h2>
            <ul className="mt-5 grid gap-4 sm:grid-cols-2">
              {stay.units.map((u) => (
                <li key={u.id} className="rounded-2xl border border-border bg-card p-5">
                  <BedDouble className="h-5 w-5 text-primary" aria-hidden="true" />
                  <h3 className="mt-3 font-sans text-base font-bold">{u.name}</h3>
                  <UnitGallery unit={u} propertyCover={stay.coverImage} />
                  <p className="mt-1 text-sm text-muted-foreground">
                    {u.bedrooms === 0
                      ? "Studio"
                      : `${u.bedrooms} bedroom${u.bedrooms === 1 ? "" : "s"}`}{" "}
                    · {u.bathrooms} bath · sleeps {u.maxGuests}
                  </p>
                  {u.bedSummary && <p className="text-sm text-muted-foreground">{u.bedSummary}</p>}
                  <p className="mt-3 text-sm font-bold">
                    <DisplayMoney amountMinor={u.basePriceMinor} currency={stay.currency} />{" "}
                    <span className="font-medium text-muted-foreground">base rate per night</span>
                  </p>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="amenities-title">
            <h2 id="amenities-title" className="text-2xl font-semibold">
              Amenities
            </h2>
            <ul className="mt-5 grid gap-3 sm:grid-cols-2">
              {stay.amenities.map((a) => (
                <li key={a} className="flex items-center gap-3 text-sm">
                  <Check className="h-4 w-4 text-primary" aria-hidden="true" />
                  {label(AMENITY_LABELS, a)}
                </li>
              ))}
            </ul>
            <h3 className="mt-8 flex items-center gap-2 font-sans text-base font-bold">
              <Accessibility className="h-5 w-5 text-primary" aria-hidden="true" />
              Accessibility
            </h3>
            {stay.accessibility.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">
                No accessibility features are listed for this stay.
              </p>
            ) : (
              <ul className="mt-3 grid gap-3 sm:grid-cols-2">
                {stay.accessibility.map((a) => (
                  <li key={a} className="flex items-center gap-3 text-sm">
                    <Check className="h-4 w-4 text-primary" aria-hidden="true" />
                    {label(ACCESS_LABELS, a)}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="policies-title">
            <h2 id="policies-title" className="text-2xl font-semibold">
              Policies
            </h2>
            <dl className="mt-5 grid gap-5 sm:grid-cols-2">
              <div className="rounded-2xl bg-secondary p-5">
                <dt className="flex items-center gap-2 text-sm font-bold">
                  <Clock className="h-4 w-4 text-primary" aria-hidden="true" />
                  Check-in and check-out
                </dt>
                <dd className="mt-2 text-sm text-muted-foreground">
                  Check-in from {stay.checkInTime}, check-out by {stay.checkOutTime} (local time).
                  Minimum stay {stay.minNights} night{stay.minNights === 1 ? "" : "s"}
                  {stay.leadDays > 0
                    ? `, booked at least ${stay.leadDays} day${stay.leadDays === 1 ? "" : "s"} ahead`
                    : ""}
                  .
                </dd>
              </div>
              <div className="rounded-2xl bg-secondary p-5">
                <dt className="text-sm font-bold">
                  Cancellation: {policy?.label ?? stay.cancellationPolicy}
                </dt>
                <dd className="mt-2 text-sm text-muted-foreground">{policy?.detail}</dd>
              </div>
              <div className="rounded-2xl bg-secondary p-5">
                <dt className="text-sm font-bold">House rules</dt>
                <dd className="mt-2 text-sm text-muted-foreground">
                  <ul className="list-disc space-y-1 pl-4">
                    {stay.houseRules.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </dd>
              </div>
              <div className="rounded-2xl bg-secondary p-5">
                <dt className="flex items-center gap-2 text-sm font-bold">
                  <MapPin className="h-4 w-4 text-primary" aria-hidden="true" />
                  Location
                </dt>
                <dd className="mt-2 text-sm text-muted-foreground">
                  {stay.neighbourhood ? `${stay.neighbourhood}, ` : ""}
                  {stay.destination.name}, {stay.destination.country}. The exact address is shared
                  after your booking is confirmed.
                </dd>
              </div>
            </dl>
          </section>

          <section aria-labelledby="reviews-title">
            <h2 id="reviews-title" className="text-2xl font-semibold">
              Guest reviews
            </h2>
            {stay.reviews.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">
                No reviews yet. Reviews can only be written by guests after a completed stay.
              </p>
            ) : (
              <ul className="mt-5 grid gap-5 sm:grid-cols-2">
                {stay.reviews.map((r) => (
                  <li key={r.id} className="rounded-2xl border border-border bg-card p-5">
                    <span className="flex gap-0.5" aria-label={`${r.rating} out of 5`}>
                      {Array.from({ length: 5 }, (_, i) => (
                        <Star
                          key={i}
                          className={
                            i < r.rating
                              ? "h-4 w-4 fill-champagne text-champagne"
                              : "h-4 w-4 text-border"
                          }
                          aria-hidden="true"
                        />
                      ))}
                    </span>
                    {r.title && <h3 className="mt-3 font-sans text-base font-bold">{r.title}</h3>}
                    <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{r.body}</p>
                    <p className="mt-3 text-xs font-semibold">
                      {r.author}
                      {r.stayedOn
                        ? ` · stayed ${formatDate(r.stayedOn, { month: "long", year: "numeric" })}`
                        : ""}
                      {r.isDemo ? " · sample review" : ""}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside aria-label="Reserve" className="hidden lg:block">
          <div className="sticky top-24">
            <BookingPanel stay={stay} search={search} onSearch={onSearch} />
          </div>
        </aside>
      </div>

      {stay.similar.length > 0 && (
        <section aria-labelledby="similar-title" className="mt-20">
          <h2 id="similar-title" className="text-3xl font-semibold">
            More in {stay.destination.name}
          </h2>
          <div className="mt-6 grid gap-7 sm:grid-cols-2 lg:grid-cols-3">
            {stay.similar.map((s) => (
              <StayCard key={s.slug} stay={s} carry={search} />
            ))}
          </div>
        </section>
      )}

      <div className="fixed inset-x-0 bottom-14 z-30 border-t border-border bg-background/97 px-5 py-3 backdrop-blur-md md:bottom-0 lg:hidden">
        <div className="flex items-center justify-between gap-4">
          <p className="text-sm text-muted-foreground">
            from{" "}
            <span className="block text-lg font-extrabold text-foreground">
              <DisplayMoney
                amountMinor={Math.min(...stay.units.map((u) => u.basePriceMinor))}
                currency={stay.currency}
              />{" "}
              <span className="text-xs font-medium text-muted-foreground">/ night</span>
            </span>
          </p>
          <Sheet>
            <SheetTrigger asChild>
              <Button size="lg" className="rounded-xl px-7 font-bold">
                {search.in && search.out ? "See total" : "Check availability"}
              </Button>
            </SheetTrigger>
            <SheetContent
              side="bottom"
              className="max-h-[92vh] overflow-y-auto rounded-t-3xl bg-background p-4"
            >
              <SheetHeader className="p-0 pb-3">
                <SheetTitle>Your stay at {stay.name}</SheetTitle>
              </SheetHeader>
              <BookingPanel stay={stay} search={search} onSearch={onSearch} />
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </div>
  );
}
