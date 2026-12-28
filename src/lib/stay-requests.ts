import { z } from "zod";

const requestId = z.uuid();
const note = z.string().trim().max(1000).optional();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const stayDates = z
  .object({ arrival: z.iso.date(), departure: z.iso.date() })
  .refine((value) => value.arrival < value.departure, "Departure must follow arrival.");

const requestVariants = z.discriminatedUnion("requestType", [
  z.object({
    bookingId: requestId,
    idempotencyKey: requestId,
    requestType: z.literal("early_check_in"),
    requestedTime: time,
    note,
  }),
  z.object({
    bookingId: requestId,
    idempotencyKey: requestId,
    requestType: z.literal("late_check_out"),
    requestedTime: time,
    note,
  }),
  z
    .object({
      bookingId: requestId,
      idempotencyKey: requestId,
      requestType: z.literal("stay_extension"),
      ...stayDates.shape,
      note,
    })
    .refine((value) => value.arrival < value.departure, "Departure must follow arrival."),
  z
    .object({
      bookingId: requestId,
      idempotencyKey: requestId,
      requestType: z.literal("date_change"),
      ...stayDates.shape,
      note,
    })
    .refine((value) => value.arrival < value.departure, "Departure must follow arrival."),
  z.object({
    bookingId: requestId,
    idempotencyKey: requestId,
    requestType: z.literal("unit_change"),
    unitIds: z.array(requestId).min(1).max(10),
    note,
  }),
  z.object({
    bookingId: requestId,
    idempotencyKey: requestId,
    requestType: z.literal("guest_count"),
    adults: z.number().int().min(1).max(20),
    children: z.number().int().min(0).max(20),
    infants: z.number().int().min(0).max(20),
    note,
  }),
  z.object({
    bookingId: requestId,
    idempotencyKey: requestId,
    requestType: z.literal("additional_services"),
    serviceIds: z.array(requestId).min(1).max(10),
    note,
  }),
  z.object({
    bookingId: requestId,
    idempotencyKey: requestId,
    requestType: z.literal("cancellation_refund"),
    reason: z.string().trim().min(10).max(1000),
  }),
]);

export const guestStayRequestCommand = requestVariants.transform((command) => {
  const { bookingId, idempotencyKey, requestType, ...fields } = command;
  const details =
    "requestedTime" in fields
      ? { requested_time: fields.requestedTime, ...(fields.note ? { note: fields.note } : {}) }
      : "arrival" in fields
        ? {
            arrival: fields.arrival,
            departure: fields.departure,
            ...(fields.note ? { note: fields.note } : {}),
          }
        : "unitIds" in fields
          ? { unit_ids: fields.unitIds, ...(fields.note ? { note: fields.note } : {}) }
          : "serviceIds" in fields
            ? { service_ids: fields.serviceIds, ...(fields.note ? { note: fields.note } : {}) }
            : "reason" in fields
              ? { reason: fields.reason }
              : {
                  adults: fields.adults,
                  children: fields.children,
                  infants: fields.infants,
                  ...(fields.note ? { note: fields.note } : {}),
                };
  return { bookingId, idempotencyKey, requestType, details };
});

export const stayRequestDecision = z.object({
  requestId,
  expectedVersion: z.number().int().positive(),
  decision: z.enum(["request_information", "approve_pending_reconciliation", "decline"]),
  message: z.string().trim().max(2000).optional(),
});

export const stayRequestResponse = z.object({
  requestId,
  expectedVersion: z.number().int().positive(),
  response: z.string().trim().min(10).max(2000),
});

export const stayRequestWithdrawal = z.object({
  requestId,
  expectedVersion: z.number().int().positive(),
});

export type GuestStayRequestCommand = z.output<typeof guestStayRequestCommand>;
export type GuestStayRequestInput = z.input<typeof guestStayRequestCommand>;
export type StayRequestStatus =
  | "submitted"
  | "information_requested"
  | "approved_pending_reconciliation"
  | "declined"
  | "withdrawn";
export type StayRequestRecord = {
  id: string;
  request_type: GuestStayRequestCommand["requestType"];
  details: Record<string, string | number | string[]>;
  applicant_response: string | null;
  review_message: string | null;
  status: StayRequestStatus;
  version: number;
  created_at: string;
  updated_at: string;
};

export const stayRequestStatusLabel: Record<StayRequestStatus, string> = {
  submitted: "Submitted for review",
  information_requested: "More information requested",
  approved_pending_reconciliation: "Approved, pending availability and payment reconciliation",
  declined: "Declined",
  withdrawn: "Withdrawn",
};
