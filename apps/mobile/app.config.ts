import type { ExpoConfig } from "expo/config";
import { nativeSupabaseEnvironmentErrors } from "../../src/lib/supabase-environment";

const mobileErrors = nativeSupabaseEnvironmentErrors(
  process.env,
  process.env.URBAN_ENV ?? "development",
);

if (mobileErrors.length) {
  throw new Error(
    `Invalid mobile Supabase environment; review variable names only: ${mobileErrors.join(", ")}`,
  );
}

const config: ExpoConfig = {
  name: "My Urban Staycation",
  slug: "my-urban-staycation-mobile",
  scheme: "urbanstaycation",
  version: "0.1.0",
  orientation: "portrait",
  userInterfaceStyle: "light",
  ios: {
    supportsTablet: true,
    bundleIdentifier: "com.example.myurbanstaycation.dev",
  },
  android: {
    package: "com.example.myurbanstaycation.dev",
  },
  plugins: ["expo-router", "expo-secure-store"],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    authConfigured: Boolean(
      process.env.EXPO_PUBLIC_SUPABASE_URL && process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    ),
  },
};

export default config;
