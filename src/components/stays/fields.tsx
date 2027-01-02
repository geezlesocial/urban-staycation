import { useState } from "react";
import type { DateRange } from "react-day-picker";
import { CalendarDays, Minus, Plus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatDate, fromISODate, toISODate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { intersects, type Nights } from "@/lib/availability";

const fieldClass =
  "flex min-h-14 w-full items-center gap-3 rounded-xl border border-input bg-card px-4 text-left text-sm transition-colors hover:border-primary focus-visible:border-primary";

export function FieldShell({
  icon,
  label,
  value,
  placeholder,
  className,
  ...props
}: {
  icon: React.ReactNode;
  label: string;
  value: string | null;
  placeholder: string;
  className?: string | undefined;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "value" | "className">) {
  return (
    <button type="button" className={cn(fieldClass, className)} {...props}>
      <span className="text-primary" aria-hidden="true">
        {icon}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-[0.68rem] font-bold uppercase tracking-[0.14em] text-muted-foreground">
          {label}
        </span>
        <span
          className={cn("truncate font-semibold", !value && "font-medium text-muted-foreground")}
        >
          {value ?? placeholder}
        </span>
      </span>
    </button>
  );
}

export function DateRangeField({
  occupied,
  through,
  arrival,
  departure,
  onChange,
  minDate,
  className,
}: {
  arrival?: string | undefined;
  departure?: string | undefined;
  minDate?: string | undefined;
  occupied?: Nights[] | undefined;
  through?: string | undefined;
  className?: string | undefined;
  onChange: (arrival: string | undefined, departure: string | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const [conflict, setConflict] = useState(false);
  const selected: DateRange | undefined = arrival
    ? { from: fromISODate(arrival), to: departure ? fromISODate(departure) : undefined }
    : undefined;
  const value =
    arrival && departure
      ? `${formatDate(arrival, { day: "numeric", month: "short" })} – ${formatDate(departure, { day: "numeric", month: "short" })}`
      : arrival
        ? `${formatDate(arrival, { day: "numeric", month: "short" })} – check-out`
        : null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <FieldShell
          icon={<CalendarDays className="h-5 w-5" />}
          label="Dates"
          value={value}
          placeholder="Check-in – check-out"
          className={className}
          aria-label={`Dates: ${value ?? "not selected"}`}
        />
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="range"
          modifiers={{ occupied: (date) => intersects(occupied ?? [], toISODate(date)) }}
          modifiersClassNames={{ occupied: "line-through text-destructive bg-destructive/10" }}
          selected={selected}
          {...(selected?.from ? { defaultMonth: selected.from } : {})}
          disabled={{ before: minDate ? fromISODate(minDate) : new Date() }}
          onSelect={(range) => {
            const from = range?.from ? toISODate(range.from) : undefined;
            const to = range?.to ? toISODate(range.to) : undefined;
            if (from && occupied && intersects(occupied, from, to)) {
              setConflict(true);
              return;
            }
            setConflict(false);
            onChange(from, to && to !== from ? to : undefined);
            if (from && to && to !== from) setOpen(false);
          }}
        />
        {occupied && (
          <div className="max-w-72 px-3 pb-2 text-xs" role="status">
            {conflict
              ? "Those nights are unavailable. Choose other dates."
              : "Crossed-out nights are unavailable. You may check out on the first blocked day."}
            {through && (
              <p>Calendar preview before {formatDate(through)}. Confirm dates with a quote.</p>
            )}
          </div>
        )}
        <div className="flex items-center justify-between border-t border-border px-3 py-2">
          <p className="text-xs text-muted-foreground">Pick check-in, then check-out.</p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setConflict(false);
              onChange(undefined, undefined);
            }}
          >
            Clear
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export type Guests = { adults: number; children: number; infants: number; units: number };

function Stepper({
  label,
  hint,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-6 py-3">
      <div>
        <p className="text-sm font-semibold">{label}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-9 w-9 rounded-full"
          disabled={value <= min}
          onClick={() => onChange(value - 1)}
          aria-label={`Fewer ${label.toLowerCase()}`}
        >
          <Minus />
        </Button>
        <span
          className="w-5 text-center text-sm font-bold tabular-nums"
          aria-live="polite"
          aria-label={`${value} ${label.toLowerCase()}`}
        >
          {value}
        </span>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-9 w-9 rounded-full"
          disabled={value >= max}
          onClick={() => onChange(value + 1)}
          aria-label={`More ${label.toLowerCase()}`}
        >
          <Plus />
        </Button>
      </div>
    </div>
  );
}

export function GuestsField({
  value,
  onChange,
  showUnits = true,
  className,
}: {
  value: Guests;
  onChange: (g: Guests) => void;
  showUnits?: boolean;
  className?: string | undefined;
}) {
  const total = value.adults + value.children;
  const summary = `${total} guest${total === 1 ? "" : "s"}${value.infants ? `, ${value.infants} infant${value.infants === 1 ? "" : "s"}` : ""}${showUnits ? ` · ${value.units} unit${value.units === 1 ? "" : "s"}` : ""}`;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <FieldShell
          icon={<Users className="h-5 w-5" />}
          label={showUnits ? "Guests and units" : "Guests"}
          value={summary}
          placeholder="Add guests"
          className={className}
          aria-label={`Guests: ${summary}`}
        />
      </PopoverTrigger>
      <PopoverContent className="w-80 divide-y divide-border" align="end">
        <Stepper
          label="Adults"
          hint="Ages 13 and over"
          value={value.adults}
          min={1}
          max={16}
          onChange={(adults) => onChange({ ...value, adults })}
        />
        <Stepper
          label="Children"
          hint="Ages 2 to 12"
          value={value.children}
          min={0}
          max={12}
          onChange={(children) => onChange({ ...value, children })}
        />
        <Stepper
          label="Infants"
          hint="Under 2, stay free"
          value={value.infants}
          min={0}
          max={6}
          onChange={(infants) => onChange({ ...value, infants })}
        />
        {showUnits && (
          <Stepper
            label="Units"
            hint="Homes or rooms needed"
            value={value.units}
            min={1}
            max={6}
            onChange={(units) => onChange({ ...value, units })}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}
