import type { ExpoConfig } from "expo/config";

const config: ExpoConfig = {
  name: "My Urban Staycation",
  slug: "my-urban-staycation-mobile",
  scheme: "urbanstaycation",
  version: "0.1.0",
  orientation: "portrait",
  userInterfaceStyle: "light",
  newArchEnabled: true,
  ios: {
    supportsTablet: true,
    bundleIdentifier: "com.example.myurbanstaycation.dev",
  },
  android: {
    package: "com.example.myurbanstaycation.dev",
    edgeToEdgeEnabled: true,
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
