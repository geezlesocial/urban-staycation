export type Nights = { start: string; end: string };

export function occupiedNights(stay: string): Nights[] {
  const parts = /^\[(\d{4}-\d{2}-\d{2}),(\d{4}-\d{2}-\d{2})\)$/.exec(stay);
  const start = parts?.[1];
  const end = parts?.[2];
  return start && end && start < end ? [{ start, end }] : [];
}

export function intersects(nights: Nights[], arrival: string, departure?: string) {
  return nights.some(
    ({ start, end }) =>
      arrival < end && (departure && departure > arrival ? departure > start : arrival >= start),
  );
}
