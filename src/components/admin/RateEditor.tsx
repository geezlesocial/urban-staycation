import type { Tables } from "@/integrations/supabase/types";
import { formatMoney } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Form, Field, type Save } from "./forms";
import { minor, number, text } from "./values";

type Props = {
  property: {
    id: string;
    currency: string;
    today: string;
    rate_rules: Tables<"rate_rules">[];
    addons: Tables<"addons">[];
  };
  save: Save;
};
function Rule({ property, save, rule }: { rule?: Tables<"rate_rules"> } & Props) {
  const active = !!rule && rule.starts_on <= property.today;
  const expired = !!rule && rule.ends_on < property.today;
  const summary = rule
    ? `${rule.label} · ${rule.adjust_bps / 100}% · ${rule.starts_on} – ${rule.ends_on}`
    : "Add seasonal or event rate";
  return (
    <details className="border-t py-2">
      <summary className="cursor-pointer py-2 font-semibold">
        {summary}
        {expired ? " · Ended" : ""}
      </summary>
      {expired ? (
        <p>Historical {rule.kind} rate</p>
      ) : (
        <>
          <Form
            action={rule ? "Update rate" : "Create rate"}
            submit={(data) => {
              if (
                rule &&
                !window.confirm(
                  "Change this rate for future quotes? Existing booking totals will stay unchanged.",
                )
              )
                return;
              save({
                kind: "rate_rule",
                propertyId: property.id,
                id: rule?.id,
                fields: {
                  label: text(data, "label"),
                  kind: text(data, "type") === "event" ? "event" : "season",
                  starts_on: text(data, "start"),
                  ends_on: text(data, "end"),
                  adjust_bps: number(data, "adjustment"),
                },
              });
            }}
          >
            <Field name="label" label="Rate name" value={rule?.label} locked={active} />
            {active ? (
              <Field name="type" label="Rate type" value={rule.kind} locked />
            ) : (
              <Field name="type" label="Rate type" value={rule?.kind ?? "season"}>
                <option value="season">Season</option>
                <option value="event">Event</option>
              </Field>
            )}
            <Field
              name="start"
              label="First night"
              type="date"
              value={rule?.starts_on}
              locked={active}
            />
            <Field name="end" label="Last night (inclusive)" type="date" value={rule?.ends_on} />
            <Field
              name="adjustment"
              label="Adjustment in basis points (1000 = +10%, −500 = −5%)"
              type="number"
              value={rule?.adjust_bps}
              locked={active}
            />
          </Form>
          {rule && !active && (
            <Button
              className="mt-3"
              variant="outline"
              onClick={() => {
                if (
                  window.confirm(
                    `Remove the future rate “${rule.label}”? Existing booking totals will stay unchanged.`,
                  )
                )
                  save({
                    kind: "remove_future_rate",
                    id: rule.id,
                    propertyId: property.id,
                    starts: rule.starts_on,
                    ends: rule.ends_on,
                    label: rule.label,
                    adjustment: rule.adjust_bps,
                    rateType: rule.kind === "season" ? "season" : "event",
                  });
              }}
            >
              Remove future rate
            </Button>
          )}
        </>
      )}
    </details>
  );
}
function Extra({ property, save, item }: { item?: Tables<"addons"> } & Props) {
  return (
    <details className="border-t py-2">
      <summary className="cursor-pointer py-2 font-semibold">
        {item
          ? `${item.name} · ${formatMoney(item.price_minor, property.currency)} per ${item.charge_per}${item.is_active ? "" : " · Paused"}`
          : "Add extra"}
      </summary>
      <Form
        action={item ? "Update extra" : "Create extra"}
        submit={(data) => {
          if (
            item &&
            !window.confirm(
              "Change this extra for future quotes? Existing booking totals will stay unchanged.",
            )
          )
            return;
          const mode = text(data, "mode");
          save({
            kind: "extra",
            id: item?.id,
            propertyId: property.id,
            fields: {
              name: text(data, "name"),
              description: text(data, "description"),
              price_minor: minor(data, "price"),
              charge_per: mode === "night" || mode === "guest" ? mode : "stay",
              is_active: data.has("active"),
            },
          });
        }}
      >
        <Field name="name" label="Extra name" value={item?.name} />
        <Field
          name="price"
          label={`Price (${property.currency})`}
          type="number"
          step="0.01"
          value={item ? item.price_minor / 100 : undefined}
        />
        <Field name="description" label="Description" value={item?.description} optional />
        <Field name="mode" label="Charge per" value={item?.charge_per ?? "stay"}>
          <option value="stay">Stay</option>
          <option value="night">Night</option>
          <option value="guest">Guest</option>
        </Field>
        <label className="flex min-h-10 items-center gap-2">
          <input type="checkbox" name="active" defaultChecked={item?.is_active ?? false} />{" "}
          Available to guests
        </label>
      </Form>
    </details>
  );
}
export function RateEditor(props: Props) {
  const { property } = props;
  return (
    <div className="space-y-2 pt-3">
      <h3 className="font-sans font-bold">Seasonal and event rates</h3>
      <p>
        Season adjustments add together. On event nights, only the highest event adjustment applies
        in place of season rates. Weekend adjustments still apply. Only the end date of an active
        rate can change.
      </p>
      {property.rate_rules
        .slice()
        .sort((left, right) => left.starts_on.localeCompare(right.starts_on))
        .map((rule) => (
          <Rule key={JSON.stringify(rule)} rule={rule} {...props} />
        ))}
      <Rule key={"new-rate-" + property.rate_rules.length} {...props} />
      <h3 className="pt-2 font-sans font-bold">Optional extras</h3>
      <p>
        Create extras paused or enable them for guests. Remove availability to pause an existing
        extra.
      </p>
      {property.addons.map((item) => (
        <Extra key={JSON.stringify(item)} item={item} {...props} />
      ))}
      <Extra key={"new-extra-" + property.addons.length} {...props} />
    </div>
  );
}
