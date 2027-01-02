import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  listMyVendorApplications,
  listVendorApplicationDocuments,
  listVendorReviewQueue,
  uploadVendorApplicationDocument,
  archiveVendorApplicationDocument,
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
export const uploadVendorApplicationDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((value: FormData) => z.instanceof(FormData).parse(value))
  .handler(({ context, data }) =>
    uploadVendorApplicationDocument(context, {
      applicationId: z.uuid().parse(data.get("applicationId")),
      idempotencyKey: z.uuid().parse(data.get("idempotencyKey")),
      file: z.instanceof(File).parse(data.get("file")),
      category: z
        .enum([
          "business_registration",
          "tax_document",
          "insurance",
          "property_authorization",
          "other",
        ])
        .parse(data.get("category")),
      description: z.string().trim().min(5).max(500).parse(data.get("description")),
    }),
  );
export const archiveVendorApplicationDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ attachmentId: z.uuid(), expectedVersion: version }))
  .handler(({ context, data }) => archiveVendorApplicationDocument(context, data));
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
