import { z } from "zod";

const uniqueIds = (ids: string[]) => new Set(ids).size === ids.length;

export const bookingAmendmentInputSchema = z.object({
  reference: z.string().regex(/^MUS-[A-Z0-9]{8}$/),
  arrival: z.iso.date(),
  departure: z.iso.date(),
  adults: z.number().int().min(1).max(16),
  children: z.number().int().min(0).max(12),
  infants: z.number().int().min(0).max(6),
  unitIds: z.array(z.string().uuid()).min(1).max(6).refine(uniqueIds, "Duplicate units"),
});

export const acceptedBookingAmendmentSchema = bookingAmendmentInputSchema.extend({
  expectedUpdatedAt: z.iso.datetime(),
  acceptedTotalMinor: z.number().int().min(0).max(2147483647),
  acceptedCurrency: z.string().regex(/^[A-Z]{3}$/),
});

export type BookingAmendmentInput = z.infer<typeof bookingAmendmentInputSchema>;
