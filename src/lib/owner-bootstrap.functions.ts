import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  bootstrapOwner as bootstrapOwnerServer,
  changeGlobalRole as changeGlobalRoleServer,
  getOwnerBootstrapStatus as getOwnerBootstrapStatusServer,
} from "./owner-bootstrap.server";

const globalRoleChange = z.object({
  target: z.uuid(),
  role: z.enum(["owner", "admin", "staff", "support"]),
  action: z.enum(["grant", "revoke"]),
  changeRef: z.string().trim().min(8).max(120),
  reason: z.string().trim().min(8).max(500),
});

export const getOwnerBootstrapStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) => getOwnerBootstrapStatusServer(context));

export const bootstrapOwner = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) => bootstrapOwnerServer(context));

export const changeGlobalRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(globalRoleChange)
  .handler(({ context, data }) => changeGlobalRoleServer(context, data));
