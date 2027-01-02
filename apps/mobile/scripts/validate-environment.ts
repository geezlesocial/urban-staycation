import { nativeSupabaseEnvironmentErrors } from "../../../src/lib/supabase-environment";

const errors = nativeSupabaseEnvironmentErrors(process.env, process.env.URBAN_ENV ?? "development");

if (errors.length) {
  throw new Error(
    `Invalid mobile Supabase environment; review variable names only: ${errors.join(", ")}`,
  );
}
