import { localDate } from "./stay-date";

export type OperationsScheduleSource = {
  id: string;
  reference: string;
  status: string;
  arrival: string;
  departure: string;
  guest_name: string;
  properties: { name: string; timezone: string };
  booking_units: Array<{ unit_name: string }>;
  booking_events: Array<{ to_status: string }>;
};

export type OperationsScheduleEntry = {
  id: string;
  reference: string;
  guestName: string;
  propertyName: string;
  unitNames: string[];
  date: string;
  kind: "arrival" | "departure";
};

function addDays(day: string, amount: number) {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

/** Build a timezone-aware 14-day staff schedule from caller-scoped booking rows. */
export function buildOperationsSchedule(
  rows: OperationsScheduleSource[],
  now = new Date(),
): { arrivals: OperationsScheduleEntry[]; departures: OperationsScheduleEntry[] } {
  const arrivals: OperationsScheduleEntry[] = [];
  const departures: OperationsScheduleEntry[] = [];
  for (const row of rows) {
    const today = localDate(now, row.properties.timezone);
    const until = addDays(today, 14);
    const checkedIn = row.booking_events.some((event) => event.to_status === "checked_in");
    const base = {
      id: row.id,
      reference: row.reference,
      guestName: row.guest_name,
      propertyName: row.properties.name,
      unitNames: row.booking_units.map((unit) => unit.unit_name),
    };
    if (row.status === "confirmed" && !checkedIn && row.arrival >= today && row.arrival < until)
      arrivals.push({ ...base, date: row.arrival, kind: "arrival" });
    if (row.status === "checked_in" && row.departure >= today && row.departure < until)
      departures.push({ ...base, date: row.departure, kind: "departure" });
  }
  const sort = (left: OperationsScheduleEntry, right: OperationsScheduleEntry) =>
    left.date.localeCompare(right.date) ||
    left.propertyName.localeCompare(right.propertyName) ||
    left.reference.localeCompare(right.reference);
  arrivals.sort(sort);
  departures.sort(sort);
  return { arrivals, departures };
}
