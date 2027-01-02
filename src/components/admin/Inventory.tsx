import type { Tables } from "@/integrations/supabase/types";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { card, Field, Form, type DeskData, type Save } from "./forms";
import { minor, number, text } from "./values";
import { RateEditor } from "./RateEditor";
import { PropertyGalleryEditor } from "./PropertyGalleryEditor";
import { UnitGalleryEditor } from "./UnitGalleryEditor";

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
  onDraftCreated,
}: {
  property?: Property;
  destinations: Catalog["destinations"];
  save: Save;
  onDraftCreated?: (slug: string) => void;
}) {
  return (
    <Form
      action={property ? "Save property" : "Create draft"}
      submit={async (data) => {
        const slug = text(data, "slug");
        const saved = await save({
          kind: "property",
          id: property?.id,
          fields: {
            name: text(data, "name"),
            slug,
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
        });
        if (saved && !property) onDraftCreated?.(slug);
      }}
    >
      <details open className="grid gap-3 rounded-xl border p-4 sm:col-span-2">
        <summary className="cursor-pointer font-semibold">Overview</summary>
        <div className="grid gap-4 pt-2 sm:grid-cols-2">
          <Field name="name" label="Property name" value={property?.name} />
          <Field
            name="slug"
            label="URL slug (lowercase, hyphenated)"
            value={property?.slug}
            locked={!!property}
          />
          <Field name="type" label="Property type" value={property?.property_type} />
          <Field name="tagline" label="Short description" value={property?.tagline} optional />
          <div className="sm:col-span-2">
            <Field
              name="description"
              label="Property description and highlights"
              type="textarea"
              value={property?.description}
              optional
            />
          </div>
          <Field
            name="currency"
            label="Currency code"
            value={property?.currency ?? "PHP"}
            locked={!!property}
          />
        </div>
      </details>

      <details className="grid gap-3 rounded-xl border p-4 sm:col-span-2">
        <summary className="cursor-pointer font-semibold">Location and destination</summary>
        <div className="grid gap-4 pt-2 sm:grid-cols-2">
          <Field name="destination" label="Destination" value={property?.destination_id}>
            <option value="">Choose destination</option>
            {destinations.map((dest) => (
              <option value={dest.id} key={dest.id}>
                {dest.name}
                {dest.is_demo ? " · Demo" : ""}
              </option>
            ))}
          </Field>
          <Field name="area" label="Neighbourhood" value={property?.neighbourhood} optional />
          <p className="text-xs text-muted-foreground sm:col-span-2">
            Address and map-coordinate editing are not part of the current property editor contract.
          </p>
        </div>
      </details>

      <details className="grid gap-3 rounded-xl border p-4 sm:col-span-2">
        <summary className="cursor-pointer font-semibold">Media and gallery</summary>
        <div className="grid gap-3 pt-2 text-sm text-muted-foreground">
          {property ? (
            <>
              <p>
                Use this property’s Gallery section above to attach or edit its property-scoped
                images. Private uploads appear only when the server upload gate and private bucket
                checks pass.
              </p>
              <Link
                to="/admin/$section"
                params={{ section: "media" }}
                className="text-sm font-semibold text-primary underline"
              >
                Browse the shared media inventory
              </Link>
            </>
          ) : (
            <p>
              Save this property as a draft first. The saved property’s Gallery section will then
              provide the existing media controls; private uploads stay hidden unless storage is
              verified and enabled.
            </p>
          )}
          <p>
            The shared inventory lists authorized CMS and property images. Cross-property and
            CMS-to-property attachment remain scoped; unit media and video processing are not
            available yet.
          </p>
        </div>
      </details>

      <details className="grid gap-3 rounded-xl border p-4 sm:col-span-2">
        <summary className="cursor-pointer font-semibold">Accommodation units</summary>
        <p className="pt-2 text-sm text-muted-foreground">
          Save the draft, then add accommodation units in the existing Units section. Unit media is
          not available yet.
        </p>
        <a className="text-sm font-semibold text-primary underline" href="/admin/units">
          Open unit management
        </a>
      </details>

      <details className="grid gap-3 rounded-xl border p-4 sm:col-span-2">
        <summary className="cursor-pointer font-semibold">Amenities and accessibility</summary>
        <div className="grid gap-4 pt-2 sm:grid-cols-2">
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
        </div>
      </details>

      <details className="grid gap-3 rounded-xl border p-4 sm:col-span-2">
        <summary className="cursor-pointer font-semibold">Pricing and availability</summary>
        <div className="grid gap-4 pt-2 sm:grid-cols-2">
          <Field
            name="min"
            label="Minimum nights"
            type="number"
            value={property?.min_nights ?? 1}
          />
          <Field
            name="max"
            label="Maximum nights"
            type="number"
            value={property?.max_nights ?? 60}
          />
          <Field name="lead" label="Lead days" type="number" value={property?.lead_days ?? 0} />
          <p className="self-center text-xs text-muted-foreground">
            Nightly prices and availability rules are managed through the existing Pricing and Units
            sections after the draft is saved.
          </p>
        </div>
        <div className="flex flex-wrap gap-4">
          <a className="text-sm font-semibold text-primary underline" href="/admin/pricing">
            Open pricing rules
          </a>
          <a className="text-sm font-semibold text-primary underline" href="/admin/units">
            Open unit rates
          </a>
        </div>
      </details>

      <details className="grid gap-3 rounded-xl border p-4 sm:col-span-2">
        <summary className="cursor-pointer font-semibold">Policies and arrival</summary>
        <div className="grid gap-4 pt-2 sm:grid-cols-2">
          <Field
            name="policy"
            label="Cancellation"
            value={property?.cancellation_policy ?? "moderate"}
          >
            {["flexible", "moderate", "strict"].map((policy) => (
              <option key={policy}>{policy}</option>
            ))}
          </Field>
          <Field
            name="in"
            type="time"
            label="Check-in"
            value={property?.check_in_time ?? "15:00"}
          />
          <Field
            name="out"
            type="time"
            label="Check-out"
            value={property?.check_out_time ?? "11:00"}
          />
          <div className="sm:col-span-2">
            <Field
              name="rules"
              label="House rules (one per line)"
              type="textarea"
              value={property?.house_rules.join("\n")}
              optional
            />
          </div>
        </div>
      </details>

      <details className="grid gap-3 rounded-xl border p-4 sm:col-span-2">
        <summary className="cursor-pointer font-semibold">SEO and visibility</summary>
        <div className="grid gap-3 pt-2 text-sm text-muted-foreground">
          <p>
            The current property contract has no separate SEO title or description fields. The URL
            slug, short description, and property description remain the supported public metadata.
          </p>
          <label className="font-medium text-foreground">
            <input name="featured" type="checkbox" defaultChecked={property?.is_featured} /> Feature
            on homepage when published
          </label>
        </div>
      </details>

      <details className="grid gap-3 rounded-xl border p-4 sm:col-span-2">
        <summary className="cursor-pointer font-semibold">Publication and review</summary>
        <div className="grid gap-3 pt-2 text-sm text-muted-foreground">
          <p>
            New properties are saved as drafts. Publication is a separate action on a saved property
            and requires a gallery image, a selected cover, and an active unit with a nightly price.
          </p>
          <label className="font-medium text-foreground">
            <input
              name="instant"
              type="checkbox"
              defaultChecked={property?.instant_book ?? false}
            />
            Instant booking with verified payment
          </label>
        </div>
      </details>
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
        <fieldset className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
          <legend className="px-1 text-sm font-semibold">Overview</legend>
          <Field name="name" label="Unit name" value={unit?.name} />
          <p className="self-center text-xs text-muted-foreground">
            Accommodation type is inherited from this property: {property.property_type}. The
            current unit contract does not store a separate unit category.
          </p>
          <Field name="summary" label="Bed configuration" value={unit?.bed_summary} optional />
        </fieldset>
        <fieldset className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
          <legend className="px-1 text-sm font-semibold">Layout and guest capacity</legend>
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
        </fieldset>
        <fieldset className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
          <legend className="px-1 text-sm font-semibold">Pricing and availability</legend>
          <Field
            name="price"
            type="number"
            step="0.01"
            label={`Nightly price (${property.currency})`}
            value={unit ? unit.base_price_minor / 100 : null}
          />
          <label className="flex items-center gap-2 self-center text-sm">
            <input name="active" type="checkbox" defaultChecked={unit?.is_active ?? true} />
            Active for guest booking
          </label>
          <p className="text-xs text-muted-foreground sm:col-span-2">
            Reservation availability and operational readiness are validated by their existing
            booking and unit-operations contracts. This control does not override a reservation or
            maintenance block.
          </p>
        </fieldset>
      </Form>
      {unit ? (
        <UnitGalleryEditor unitId={unit.id} propertyId={property.id} />
      ) : (
        <p className="mt-3 text-xs text-muted-foreground">
          Save this unit first. Its unit-specific image gallery will then appear in the saved unit
          editor.
        </p>
      )}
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

export function Inventory({ catalog, save }: { catalog: Catalog; save: Save }) {
  const { section, rows, destinations } = catalog;
  const [createdDraftSlug, setCreatedDraftSlug] = useState<string | null>(null);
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
            <summary className="cursor-pointer font-bold text-primary">Add property draft</summary>
            <p className="pt-2 text-sm text-muted-foreground">
              Create the private draft first, then continue with its gallery, units and pricing.
            </p>
            <Listing save={save} destinations={destinations} onDraftCreated={setCreatedDraftSlug} />
          </details>
          {createdDraftSlug && (
            <aside
              role="status"
              className="grid gap-2 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm"
            >
              <p>
                Draft <strong>{createdDraftSlug}</strong> was saved. Find it below, open its
                property card, and expand Gallery to continue media setup.
              </p>
              <a
                className="w-fit font-semibold text-primary underline"
                href={`/admin/properties?q=${encodeURIComponent(createdDraftSlug)}`}
              >
                Find this draft
              </a>
              <p className="text-muted-foreground">
                Then configure units and rates in the existing Units and Pricing sections. This
                workflow does not enable storage uploads.
              </p>
            </aside>
          )}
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
              <PropertyGalleryEditor
                property={property}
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
