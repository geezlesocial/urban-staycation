import type { Tables } from "@/integrations/supabase/types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { addPhoto } from "@/lib/admin.functions";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { card, Field, Form, type DeskData, type Save } from "./forms";
import { minor, number, text } from "./values";
import { RateEditor } from "./RateEditor";
import { PropertyMedia } from "@/components/stays/PropertyMedia";
import { isImageMedia } from "@/lib/property-media";

type Catalog = Extract<DeskData, { section: "properties" | "units" | "pricing" }>;
type Property = Catalog["rows"][number];
function list(data: FormData, name: string) {
  return text(data, name)
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}
function Listing({
  property,
  destinations,
  save,
}: {
  property?: Property;
  destinations: Catalog["destinations"];
  save: Save;
}) {
  return (
    <Form
      action={property ? "Save property" : "Create draft"}
      submit={(data) =>
        save({
          kind: "property",
          id: property?.id,
          fields: {
            name: text(data, "name"),
            slug: text(data, "slug"),
            currency: text(data, "currency").toUpperCase(),
            property_type: text(data, "type"),
            destination_id: text(data, "destination"),
            tagline: text(data, "tagline"),
            description: text(data, "description"),
            neighbourhood: text(data, "area"),
            min_nights: number(data, "min"),
            max_nights: number(data, "max"),
            lead_days: number(data, "lead"),
            check_in_time: text(data, "in"),
            check_out_time: text(data, "out"),
            instant_book: data.has("instant"),
            is_featured: data.has("featured"),
            cancellation_policy: text(data, "policy") as "flexible" | "moderate" | "strict",
            amenities: list(data, "amenities"),
            accessibility: list(data, "access"),
            house_rules: text(data, "rules").split("\n").filter(Boolean),
          },
        })
      }
    >
      <Field name="name" label="Name" value={property?.name} />
      <Field
        name="slug"
        label="URL slug (lowercase, hyphenated)"
        value={property?.slug}
        locked={!!property}
      />
      <Field name="destination" label="Destination" value={property?.destination_id}>
        <option value="">Choose destination</option>
        {destinations.map((dest) => (
          <option value={dest.id} key={dest.id}>
            {dest.name}
            {dest.is_demo ? " · Demo" : ""}
          </option>
        ))}
      </Field>
      <Field
        name="currency"
        label="Currency code"
        value={property?.currency ?? "PHP"}
        locked={!!property}
      />
      <Field name="type" label="Property type" value={property?.property_type} />
      <Field name="area" label="Neighbourhood" value={property?.neighbourhood} optional />
      <Field name="tagline" label="Tagline" value={property?.tagline} optional />
      <Field
        name="description"
        label="Description"
        type="textarea"
        value={property?.description}
        optional
      />
      <Field
        name="amenities"
        label="Amenities (comma-separated keys)"
        value={property?.amenities.join(", ")}
        optional
      />
      <Field
        name="access"
        label="Accessibility keys (comma-separated)"
        value={property?.accessibility.join(", ")}
        optional
      />
      <Field
        name="rules"
        label="House rules (one per line)"
        type="textarea"
        value={property?.house_rules.join("\n")}
        optional
      />
      <Field name="policy" label="Cancellation" value={property?.cancellation_policy ?? "moderate"}>
        {["flexible", "moderate", "strict"].map((policy) => (
          <option key={policy}>{policy}</option>
        ))}
      </Field>
      <Field name="in" type="time" label="Check-in" value={property?.check_in_time ?? "15:00"} />
      <Field name="out" type="time" label="Check-out" value={property?.check_out_time ?? "11:00"} />
      <Field name="min" label="Minimum nights" type="number" value={property?.min_nights ?? 1} />
      <Field name="max" label="Maximum nights" type="number" value={property?.max_nights ?? 60} />
      <Field name="lead" label="Lead days" type="number" value={property?.lead_days ?? 0} />
      <label>
        <input name="instant" type="checkbox" defaultChecked={property?.instant_book} /> Instant
        booking with verified payment
      </label>
      <label>
        <input name="featured" type="checkbox" defaultChecked={property?.is_featured} /> Feature on
        homepage when published
      </label>
    </Form>
  );
}

function Unit({
  property,
  unit,
  save,
}: {
  property: Property;
  unit?: Tables<"units">;
  save: Save;
}) {
  return (
    <details>
      <summary className="cursor-pointer py-2 font-semibold text-primary">
        {unit
          ? `${unit.name} · ${formatMoney(unit.base_price_minor, property.currency)} · ${unit.is_active ? "Active" : "Inactive"}`
          : "Add unit"}
      </summary>
      <Form
        submit={(data) =>
          save({
            kind: "unit",
            propertyId: property.id,
            id: unit?.id,
            fields: {
              name: text(data, "name"),
              bedrooms: number(data, "rooms"),
              beds: number(data, "beds"),
              bathrooms: number(data, "baths"),
              bed_summary: text(data, "summary"),
              max_guests: number(data, "guests"),
              base_price_minor: minor(data, "price"),
              is_active: data.has("active"),
            },
          })
        }
      >
        <Field name="name" label="Unit name" value={unit?.name} />
        <Field
          name="price"
          type="number"
          step="0.01"
          label={`Nightly price (${property.currency})`}
          value={unit ? unit.base_price_minor / 100 : null}
        />
        <Field name="guests" label="Maximum guests" value={unit?.max_guests ?? 2} type="number" />
        <Field name="rooms" label="Bedrooms" value={unit?.bedrooms ?? 1} type="number" />
        <Field name="beds" label="Beds" value={unit?.beds ?? 1} type="number" />
        <Field
          name="baths"
          label="Bathrooms"
          value={unit?.bathrooms ?? 1}
          type="number"
          step="0.5"
        />
        <Field name="summary" label="Bed configuration" value={unit?.bed_summary} optional />
        <label>
          <input name="active" type="checkbox" defaultChecked={unit?.is_active ?? true} /> Available
          to guests
        </label>
      </Form>
    </details>
  );
}

function Prices({ property, save }: { property: Property; save: Save }) {
  const rates = {
    weekly_discount_bps: "Weekly discount %",
    monthly_discount_bps: "Monthly discount %",
    weekend_bps: "Weekend uplift %",
    service_fee_bps: "Service fee %",
    tax_bps: "Legacy tax rate %",
    deposit_bps: "Due on booking %",
    cleaning_fee_minor: `Cleaning (${property.currency})`,
    extra_guest_fee_minor: `Extra guest (${property.currency})`,
  };
  return (
    <Form
      submit={(data) =>
        save({
          kind: "pricing",
          id: property.id,
          fields: {
            weekly_discount_bps: minor(data, "weekly_discount_bps"),
            monthly_discount_bps: minor(data, "monthly_discount_bps"),
            weekend_bps: minor(data, "weekend_bps"),
            tax_bps: minor(data, "tax_bps"),
            service_fee_bps: minor(data, "service_fee_bps"),
            deposit_bps: minor(data, "deposit_bps"),
            cleaning_fee_minor: minor(data, "cleaning_fee_minor"),
            extra_guest_fee_minor: minor(data, "extra_guest_fee_minor"),
            base_occupancy: number(data, "occupancy"),
          },
        })
      }
    >
      {Object.entries(rates).map(([key, label]) => (
        <Field
          key={key}
          name={key}
          label={label}
          type="number"
          step="0.01"
          value={property[key as keyof typeof rates] / 100}
        />
      ))}
      <Field
        name="occupancy"
        type="number"
        label="Guests included per unit"
        value={property.base_occupancy}
      />
      <p className="text-xs text-muted-foreground">
        This legacy rate applies to future quotes as one exclusive percentage. It does not establish
        your tax status or issue a fiscal document. Confirm the rate and taxable charges with your
        accountant; saved booking prices stay unchanged.
      </p>
    </Form>
  );
}

function Gallery({
  property,
  save,
  uploads,
  previews,
}: {
  property: Property;
  save: Save;
  uploads: boolean;
  previews: Record<string, string>;
}) {
  const cache = useQueryClient();
  const upload = useMutation({
    mutationFn: (data: FormData) => addPhoto({ data }),
    onSuccess: async () => {
      toast.success("Photo uploaded. Choose a cover below.");
      await cache.invalidateQueries({ queryKey: ["desk"] });
      await cache.invalidateQueries({ queryKey: ["stay", property.slug] });
    },
    onError: () => toast.error("Photo not saved. Check the file type, size and storage access."),
  });
  return (
    <details>
      <summary className="cursor-pointer py-3 font-semibold">
        Gallery · {property.property_images.length} items
      </summary>
      {[...property.property_images]
        .sort((left, right) => left.sort_order - right.sort_order)
        .map((photo) => (
          <div
            key={photo.id + ":" + property.cover_image}
            className="flex flex-wrap items-center gap-3 border-b py-3"
          >
            <PropertyMedia
              className="h-20 w-28 rounded-lg object-cover"
              src={previews[photo.url] ?? photo.url}
              alt={photo.alt}
            />
            <Form
              action="Update photo"
              submit={(data) =>
                save({
                  kind: "photo",
                  id: photo.id,
                  sort: number(data, "sort"),
                  cover: data.has("cover"),
                })
              }
            >
              <Field name="sort" type="number" label="Position" value={photo.sort_order} />
              {isImageMedia(photo.url) && (
                <label>
                  <input
                    name="cover"
                    type="checkbox"
                    defaultChecked={photo.url === property.cover_image}
                  />{" "}
                  Use as cover
                </label>
              )}
            </Form>
          </div>
        ))}
      {uploads && (
        <fieldset disabled={upload.isPending} className="min-w-0">
          <Form
            action={upload.isPending ? "Uploading…" : "Upload photo"}
            submit={(data) => upload.mutate(data)}
          >
            <input type="hidden" name="propertyId" value={property.id} />
            <input type="hidden" name="position" value={property.property_images.length} />
            <label className="grid gap-2">
              Photo (JPEG, PNG or WebP, up to 5 MB)
              <input
                className="w-full"
                type="file"
                required
                accept="image/jpeg,image/png,image/webp"
                name="photo"
              />
            </label>
            <Field name="alt" label="Image description" />
          </Form>
        </fieldset>
      )}
      <Form
        action="Add hosted media"
        submit={(data) =>
          save({
            kind: "image",
            propertyId: property.id,
            fields: {
              url: text(data, "url"),
              alt: text(data, "alt"),
              sort_order: property.property_images.length,
            },
          })
        }
      >
        <Field name="url" type="url" label="Hosted media URL (HTTPS)" />
        <Field name="alt" label="Accessible media description" />
        <p className="text-xs text-muted-foreground sm:col-span-2">
          Add an image URL, a direct MP4/WebM/OGV video, or a YouTube/Vimeo link. Choose an image as
          the property cover. Uploaded files remain unavailable until private storage is configured.
        </p>
      </Form>
    </details>
  );
}

export function Inventory({ catalog, save }: { catalog: Catalog; save: Save }) {
  const { section, rows, destinations } = catalog;
  return (
    <>
      {section === "properties" && (
        <>
          <details className={card}>
            <summary className="cursor-pointer font-bold text-primary">Add destination</summary>
            <Form
              action="Create destination"
              submit={(data) =>
                save({
                  kind: "destination",
                  fields: {
                    name: text(data, "name"),
                    slug: text(data, "slug"),
                    country: text(data, "country"),
                    timezone: text(data, "timezone"),
                  },
                })
              }
            >
              <Field name="name" label="Name" />
              <Field name="slug" label="URL slug" />
              <Field name="country" label="Country" />
              <Field name="timezone" label="Time zone (e.g. Asia/Manila)" />
            </Form>
          </details>
          <details className={card}>
            <summary className="cursor-pointer font-bold text-primary">Add property</summary>
            <Listing save={save} destinations={destinations} />
          </details>
        </>
      )}
      {rows.map((property) => (
        <details key={property.id} className={card}>
          <summary className="cursor-pointer text-base font-bold">
            {property.name}{" "}
            <span className="text-sm font-medium text-muted-foreground">
              {property.is_demo ? "Demo · " : ""}
              {property.status} · {property.units.length} units
            </span>
          </summary>
          {section === "properties" ? (
            <>
              <Button
                variant="outline"
                onClick={() =>
                  save({
                    kind: "publish",
                    id: property.id,
                    publish: property.status !== "published",
                  })
                }
              >
                {property.status === "published" ? "Unpublish" : "Publish"}
              </Button>
              <Gallery
                property={property}
                save={save}
                uploads={catalog.uploads}
                previews={catalog.previews}
              />
              <Listing property={property} save={save} destinations={destinations} />
            </>
          ) : (
            <>
              {section === "pricing" && (
                <>
                  <Prices property={property} save={save} />
                  <RateEditor property={property} save={save} />
                </>
              )}
              {property.units.map((unit) => (
                <Unit key={unit.id} property={property} unit={unit} save={save} />
              ))}
              {section === "units" && <Unit property={property} save={save} />}
            </>
          )}
        </details>
      ))}
    </>
  );
}
