import { z } from "zod";

export function stayCalendar(
  input: { reference: string; arrival: string; departure: string },
  now = new Date(),
) {
  const { reference, arrival, departure } = z
    .object({
      reference: z.string().regex(/^MUS-[A-Z0-9]{8}$/),
      arrival: z.iso.date(),
      departure: z.iso.date(),
    })
    .refine((value) => value.arrival < value.departure)
    .parse(input);
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//My Urban Staycation//Reservations//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    "UID:" + reference + "@my-urban-staycation.invalid",
    "DTSTAMP:" + stamp,
    "DTSTART;VALUE=DATE:" + arrival.replaceAll("-", ""),
    "DTEND;VALUE=DATE:" + departure.replaceAll("-", ""),
    "SUMMARY:My Urban Staycation",
    "STATUS:CONFIRMED",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}
