// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// Never set ssr.external or resolve.external: the Worker has no runtime module resolution, so
// the build fails. Never add compression (compressPublicAssets, vite-plugin-compression):
// hosting already compresses at the edge.
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { loadEnv, type ConfigEnv } from "vite";
import { supabaseEnvironmentErrors } from "./src/lib/supabase-environment";

const projectConfig = defineConfig({
  ...(process.platform === "win32" ? { nitro: { output: { dir: ".output-windows" } } } : {}),
  vite: {
    resolve: { tsconfigPaths: true },
    server: { watch: { ignored: ["**/.output/**", "**/.output-windows/**"] } },
  },
  plugins: [
    {
      name: "urban-staycation-dev-readiness",
      apply: "serve",
      configureServer(server) {
        server.middlewares.use("/__urban-staycation-dev-ready", (_request, response) => {
          response.statusCode = 200;
          response.setHeader("content-type", "text/plain; charset=utf-8");
          response.end("my-urban-staycation-ready");
        });
      },
    },
    {
      name: "nitro-rolldown-output",
      enforce: "post",
      configEnvironment(name, config) {
        if (name !== "nitro") return;
        const output = config.build?.rolldownOptions?.output ?? config.build?.rollupOptions?.output;
        for (const options of Array.isArray(output) ? output : [output]) {
          if (options?.inlineDynamicImports === false && options.codeSplitting !== undefined) {
            delete options.inlineDynamicImports;
          }
        }
      },
    },
  ],
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
});

export default async function config(env: ConfigEnv) {
  // Vite injects VITE_* values from dotenv files at build time, while TanStack
  // server functions read process.env. Validate the merged effective values so
  // a correct-looking browser config cannot hide a mismatched server backend.
  const effectiveEnvironment = { ...loadEnv(env.mode, process.cwd(), ""), ...process.env };
  const environmentMode = effectiveEnvironment["URBAN_ENV"] ?? env.mode;
  const environmentErrors = supabaseEnvironmentErrors(effectiveEnvironment, environmentMode);
  if (environmentErrors.length) {
    throw new Error(
      `Invalid Supabase/payment environment; review variable names only: ${environmentErrors.join(", ")}`,
    );
  }

  const resolved = await projectConfig(env);
  resolved.plugins = (resolved.plugins ?? []).filter(
    (plugin) => !(plugin && "name" in plugin && plugin.name === "vite-tsconfig-paths"),
  );
  return resolved;
}
