import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  listMyVendorApplications,
  listVendorApplicationDocuments,
  listVendorReviewQueue,
  registerVendorApplicationDocument,
  requestVendorApplicationInformation,
  respondVendorApplication,
  reviewVendorApplication,
  submitVendorApplication,
  withdrawVendorApplication,
} from "./vendor-applications.server";

const applicationId = z.uuid();
const version = z.int().min(1);
const submission = z.object({
  submissionKey: z.uuid(),
  legalName: z.string().trim().min(2).max(160),
  displayName: z.string().trim().min(2).max(120),
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  businessDescription: z.string().trim().min(20).max(4000),
});
export const getMyVendorApplications = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) => listMyVendorApplications(context));
export const getMyVendorApplicationDocuments = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ applicationId }))
  .handler(({ context, data }) => listVendorApplicationDocuments(context, data.applicationId));
export const submitVendorApplicationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(submission)
  .handler(({ context, data }) => submitVendorApplication(context, data));
export const withdrawVendorApplicationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ applicationId, expectedVersion: version }))
  .handler(({ context, data }) => withdrawVendorApplication(context, data));
export const respondVendorApplicationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      applicationId,
      expectedVersion: version,
      response: z.string().trim().min(5).max(4000),
    }),
  )
  .handler(({ context, data }) => respondVendorApplication(context, data));
export const registerVendorApplicationDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      applicationId,
      objectName: z.string().min(1).max(512),
      originalFilename: z.string().trim().min(1).max(180),
      mimeType: z.enum(["application/pdf", "image/jpeg", "image/png", "image/webp"]),
      sizeBytes: z
        .number()
        .int()
        .min(1)
        .max(20 * 1024 * 1024),
      sha256Hex: z.string().regex(/^[0-9a-f]{64}$/),
    }),
  )
  .handler(({ context, data }) => registerVendorApplicationDocument(context, data));
export const getVendorReviewQueue = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) => listVendorReviewQueue(context));
export const requestVendorApplicationInformationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      applicationId,
      expectedVersion: version,
      request: z.string().trim().min(10).max(2000),
    }),
  )
  .handler(({ context, data }) => requestVendorApplicationInformation(context, data));
export const reviewVendorApplicationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      applicationId,
      expectedVersion: version,
      decision: z.enum(["approved", "rejected"]),
      reason: z.string().trim().min(10).max(2000),
    }),
  )
  .handler(({ context, data }) => reviewVendorApplication(context, data));
