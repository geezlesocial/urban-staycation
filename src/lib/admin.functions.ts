import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { staffRole } from "./access.server";
import { editSchema, sections } from "./admin";
import { loadAdmin, edit } from "./admin.server";

export const getStaff = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) => staffRole(context));
export const getAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ section: z.enum(sections), offset: z.int().nonnegative() }))
  .handler(({ data, context }) => loadAdmin(context, data.section, data.offset));
export const changeAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(editSchema)
  .handler(async ({ data, context }) => {
    await edit(context, data);
    return true;
  });
