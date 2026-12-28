import type { ExpoConfig } from "expo/config";

const config: ExpoConfig = {
  name: "My Urban Staycation",
  slug: "my-urban-staycation-mobile",
  scheme: "myurbanstaycation",
  version: "0.1.0",
  orientation: "portrait",
  userInterfaceStyle: "light",
  ios: {
    supportsTablet: true,
    bundleIdentifier: "com.myurbanstaycation.app",
  },
  android: {
    package: "com.myurbanstaycation.app",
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
