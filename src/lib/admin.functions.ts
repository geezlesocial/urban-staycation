import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { staffAccessStatus, staffRole } from "./access.server";
import { adminSearchTerm, deskFilter, editSchema, sections } from "./admin";
import { loadAdmin, edit, compareSandbox, searchAdminRecords } from "./admin.server";
import { uploadPhoto } from "./media.server";
import { reportFilter } from "./reports";
import { report } from "./reports.server";

export const getReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(reportFilter)
  .handler(({ data, context }) => report(context, data));

export const addPhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((value: FormData) => z.instanceof(FormData).parse(value))
  .handler(({ context, data }) => uploadPhoto(context, data));

export const getStaff = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) => staffRole(context));
export const getStaffAccessStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => (await staffAccessStatus(context)).status);
export const reconcilePayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ id: z.uuid() }))
  .handler(({ context, data }) => compareSandbox(context, data.id));
export const getAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      section: z.enum(sections),
      offset: z.int().nonnegative(),
      filter: deskFilter.optional(),
    }),
  )
  .handler(({ data, context }) => loadAdmin(context, data.section, data.offset, data.filter));
export const searchAdminRecordsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ term: adminSearchTerm }))
  .handler(({ data, context }) => searchAdminRecords(context, data.term));
export const changeAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(editSchema)
  .handler(async ({ data, context }) => {
    await edit(context, data);
    return true;
  });
