import type { Tables } from "@/integrations/supabase/types";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { confirmPhoto, requestPhotoUpload } from "@/lib/admin.functions";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { card, Field, Form, type DeskData, type Save } from "./forms";
import { minor, number, text } from "./values";
import { RateEditor } from "./RateEditor";
import { PropertyMedia } from "@/components/stays/PropertyMedia";
import { isImageMedia } from "@/lib/property-media";
import {
  PROPERTY_IMAGE_ACCEPT,
  PROPERTY_IMAGE_MAX_BATCH,
  propertyImageMetadataError,
} from "@/lib/property-upload-policy";
import { signedPhotoUploadUrl, uploadPhotoWithProgress } from "@/lib/property-upload-client";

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
            <p>
              Use this property’s Gallery section above to manage media references. Private uploads
              appear only when the server upload gate and private bucket checks pass.
            </p>
          ) : (
            <p>
              Save this property as a draft first. The saved property’s Gallery section will then
              provide the existing media controls; private uploads stay hidden unless storage is
              verified and enabled.
            </p>
          )}
          <p>Video processing, unit media, and a shared media library are not available yet.</p>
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
  type QueueItem = {
    id: string;
    file: File;
    alt: string;
    status: "ready" | "uploading" | "failed" | "saved";
    progress: number | null;
    error?: string | undefined;
  };
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeUpload = useRef(false);
  const activeController = useRef<AbortController | null>(null);
  const previewUrls = useRef(new Map<string, string>());
  useEffect(
    () => () => {
      for (const url of previewUrls.current.values()) URL.revokeObjectURL(url);
      previewUrls.current.clear();
    },
    [],
  );

  function chooseFiles(files: FileList | null) {
    if (!files?.length) return;
    const additions = Array.from(files)
      .slice(0, PROPERTY_IMAGE_MAX_BATCH)
      .map((file) => {
        const id = crypto.randomUUID();
        if (!propertyImageMetadataError(file))
          previewUrls.current.set(id, URL.createObjectURL(file));
        return {
          id,
          file,
          alt: "",
          status: "ready" as const,
          progress: null,
          ...(propertyImageMetadataError(file) ? { error: propertyImageMetadataError(file)! } : {}),
        };
      });
    if (files.length > PROPERTY_IMAGE_MAX_BATCH)
      toast.error(`Choose no more than ${PROPERTY_IMAGE_MAX_BATCH} images at a time.`);
    setQueue((current) => [...current, ...additions]);
  }

  function updateItem(id: string, update: Partial<QueueItem>) {
    setQueue((current) => current.map((item) => (item.id === id ? { ...item, ...update } : item)));
  }

  async function refreshGallery() {
    await cache.invalidateQueries({ queryKey: ["desk"] });
    await cache.invalidateQueries({ queryKey: ["stay", property.slug] });
  }

  function removeItem(id: string) {
    const url = previewUrls.current.get(id);
    if (url) URL.revokeObjectURL(url);
    previewUrls.current.delete(id);
    setQueue((current) => current.filter((item) => item.id !== id));
  }

  function cancelActiveUpload() {
    activeController.current?.abort();
  }

  async function uploadItem(item: QueueItem, position: number) {
    if (activeUpload.current) return false;
    activeUpload.current = true;
    const controller = new AbortController();
    activeController.current = controller;
    setActiveId(item.id);
    updateItem(item.id, { status: "uploading", progress: null, error: undefined });
    try {
      const target = await requestPhotoUpload({
        data: {
          propertyId: property.id,
          name: item.file.name,
          size: item.file.size,
          type: item.file.type,
        },
      });
      const url = signedPhotoUploadUrl(import.meta.env["VITE_SUPABASE_URL"], property.id, target);
      await uploadPhotoWithProgress(
        url,
        import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"],
        item.file,
        (progress) => {
          updateItem(item.id, { progress });
        },
        controller.signal,
      );
      await confirmPhoto({
        data: {
          ticket: target.ticket,
          alt: item.alt.trim(),
          position,
        },
      });
      updateItem(item.id, { status: "saved", progress: 100, error: undefined });
      return true;
    } catch (error) {
      updateItem(item.id, {
        status: "failed",
        progress: null,
        error:
          error instanceof Error
            ? error.message
            : "Upload failed. Check storage availability and your access, then retry.",
      });
      return false;
    } finally {
      activeController.current = null;
      activeUpload.current = false;
      setActiveId(null);
    }
  }

  async function uploadReadyItems() {
    let position =
      property.property_images.length + queue.filter((item) => item.status === "saved").length;
    let saved = 0;
    for (const item of queue) {
      if (item.status !== "ready" || !item.alt.trim() || propertyImageMetadataError(item.file))
        continue;
      if (!(await uploadItem(item, position))) break;
      position += 1;
      saved += 1;
    }
    if (saved) {
      await refreshGallery();
      toast.success(`${saved} ${saved === 1 ? "image" : "images"} saved to the property gallery.`);
    }
  }
  const totalBatchBytes = queue.reduce((total, item) => total + item.file.size, 0);
  const transferredBatchBytes = queue.reduce(
    (total, item) =>
      total +
      (item.status === "saved"
        ? item.file.size
        : item.status === "uploading" && item.progress !== null
          ? (item.file.size * item.progress) / 100
          : 0),
    0,
  );
  const batchProgress =
    totalBatchBytes > 0 ? Math.round((transferredBatchBytes / totalBatchBytes) * 100) : 0;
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
        <section
          aria-label="Upload property images"
          className="mt-4 grid gap-3 rounded-xl border p-4"
        >
          <div>
            <h3 className="font-semibold">Upload from device</h3>
            <p className="text-sm text-muted-foreground">
              Select up to {PROPERTY_IMAGE_MAX_BATCH} JPEG, PNG or WebP images, up to 5 MB each.
              Files are uploaded to private storage and added to this gallery after server
              validation.
            </p>
          </div>
          <label className="grid cursor-pointer gap-2 rounded-lg border border-dashed p-4 text-sm">
            <span>Browse device files</span>
            <input
              aria-label="Choose property images from device"
              className="w-full"
              type="file"
              multiple
              accept={PROPERTY_IMAGE_ACCEPT}
              disabled={activeId !== null}
              onChange={(event) => {
                chooseFiles(event.currentTarget.files);
                event.currentTarget.value = "";
              }}
            />
          </label>
          <label className="grid cursor-pointer gap-2 rounded-lg border border-dashed p-4 text-sm">
            <span>Take a property photo with this device</span>
            <input
              aria-label="Capture property image with device camera"
              className="w-full"
              type="file"
              accept={PROPERTY_IMAGE_ACCEPT}
              capture="environment"
              disabled={activeId !== null}
              onChange={(event) => {
                chooseFiles(event.currentTarget.files);
                event.currentTarget.value = "";
              }}
            />
            <span className="text-xs text-muted-foreground">
              Camera capture appears when supported by your device and browser.
            </span>
          </label>
          {queue.length > 0 && (
            <div className="grid gap-3" aria-label="Selected image uploads">
              {queue.map((item) => {
                const preview = previewUrls.current.get(item.id);
                return (
                  <article
                    key={item.id}
                    className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[7rem_1fr]"
                  >
                    {preview && (
                      <img
                        src={preview}
                        alt={`Local preview of ${item.file.name}; not uploaded yet`}
                        className="h-24 w-28 rounded object-cover"
                      />
                    )}
                    <div className="grid min-w-0 gap-2">
                      <p className="break-all text-sm font-medium">{item.file.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {(item.file.size / 1024 / 1024).toFixed(2)} MB ·{" "}
                        {item.status === "uploading"
                          ? item.progress === 100
                            ? "Verifying stored image…"
                            : item.progress === null
                              ? "Preparing secure upload…"
                              : `Uploading… ${item.progress}%`
                          : item.status === "saved"
                            ? "Saved to property gallery"
                            : (item.error ?? "Ready to upload")}
                      </p>
                      {item.status === "uploading" && item.progress !== null && (
                        <progress
                          aria-label={`Upload progress for ${item.file.name}`}
                          max={100}
                          value={item.progress}
                          className="h-2 w-full"
                        />
                      )}
                      {item.status !== "saved" && (
                        <label className="grid gap-1 text-sm">
                          Image description
                          <input
                            className="rounded-md border px-3 py-2"
                            aria-label={`Image description for ${item.file.name}`}
                            maxLength={120}
                            value={item.alt}
                            disabled={activeId !== null}
                            onChange={(event) => updateItem(item.id, { alt: event.target.value })}
                          />
                        </label>
                      )}
                      {item.status === "uploading" && item.progress !== 100 ? (
                        <Button type="button" variant="outline" onClick={cancelActiveUpload}>
                          Cancel upload
                        </Button>
                      ) : item.status === "uploading" ? (
                        <span className="text-sm text-muted-foreground">
                          Finishing verification…
                        </span>
                      ) : item.status === "failed" ? (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            disabled={activeId !== null || !item.alt.trim()}
                            onClick={async () => {
                              const uploaded = await uploadItem(
                                item,
                                property.property_images.length +
                                  queue.filter((queued) => queued.status === "saved").length,
                              );
                              if (uploaded) await refreshGallery();
                            }}
                          >
                            Retry upload
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={activeId !== null}
                            onClick={() => removeItem(item.id)}
                          >
                            Remove selected file
                          </Button>
                        </div>
                      ) : item.status !== "saved" ? (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={activeId !== null}
                          onClick={() => removeItem(item.id)}
                        >
                          Remove selected file
                        </Button>
                      ) : null}
                    </div>
                  </article>
                );
              })}
              <Button
                type="button"
                disabled={
                  activeId !== null ||
                  !queue.some(
                    (item) =>
                      item.status === "ready" &&
                      item.alt.trim() &&
                      !propertyImageMetadataError(item.file),
                  )
                }
                onClick={() => void uploadReadyItems()}
              >
                {activeId ? "Uploading…" : "Upload selected images"}
              </Button>
              {activeId !== null && (
                <div className="grid gap-1 text-sm" aria-live="polite">
                  <span>Overall batch transfer: {batchProgress}%</span>
                  <progress
                    aria-label="Overall property image upload progress"
                    max={100}
                    value={batchProgress}
                    className="h-2 w-full"
                  />
                </div>
              )}
              <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
                {activeId
                  ? "Uploading one image. Other selected files remain queued."
                  : "Upload status is reported for each selected file."}
              </p>
            </div>
          )}
        </section>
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
