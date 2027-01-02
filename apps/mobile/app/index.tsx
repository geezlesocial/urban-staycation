import { useEffect } from "react";
import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useAuth } from "@/src/auth/context";

export default function HomeScreen() {
  const { configured, ready, user } = useAuth();

  useEffect(() => {
    if (user) router.replace("/account");
  }, [user]);

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.content}>
        <View style={styles.brandRow}>
          <View style={styles.brandIcon} accessibilityElementsHidden>
            <Text style={styles.brandIconText}>M</Text>
          </View>
          <View>
            <Text style={styles.brandName}>My Urban</Text>
            <Text style={styles.brandTag}>STAYCATION</Text>
          </View>
        </View>

        <View style={styles.hero}>
          <Text style={styles.eyebrow}>YOUR CITY ESCAPE</Text>
          <Text style={styles.title}>A better stay starts here.</Text>
          <Text style={styles.body}>
            Discover considered city homes and keep your stay details close at hand.
          </Text>
        </View>

        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            style={styles.primaryButton}
            onPress={() => router.push("/auth")}
          >
            <Text style={styles.primaryButtonText}>Sign in</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            style={styles.secondaryButton}
            onPress={() => router.push("/auth?mode=signup")}
          >
            <Text style={styles.secondaryButtonText}>Create account</Text>
          </Pressable>
        </View>

        <View style={styles.statusCard}>
          <View style={[styles.statusDot, configured && ready && styles.statusDotOn]} />
          <Text style={styles.statusText}>
            {!configured
              ? "Sign-in setup is not configured on this device yet."
              : ready
                ? "Secure account sign-in is ready."
                : "Checking your secure sign-in session…"}
          </Text>
        </View>
        <Text style={styles.note}>
          Booking, payment and messaging features will appear after their services are connected and
          verified.
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: "#f8f7f3" },
  content: { flex: 1, justifyContent: "center", paddingHorizontal: 26 },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 11 },
  brandIcon: {
    width: 42,
    height: 42,
    borderWidth: 1.5,
    borderColor: "#caa967",
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  brandIconText: { color: "#102d48", fontSize: 22, fontWeight: "700" },
  brandName: { color: "#102d48", fontFamily: "Georgia", fontSize: 18 },
  brandTag: {
    color: "#102d48",
    fontSize: 9,
    letterSpacing: 3,
    marginTop: 1,
  },
  hero: { marginTop: 70, marginBottom: 35 },
  eyebrow: {
    color: "#087d76",
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 2.1,
  },
  title: {
    color: "#102d48",
    fontFamily: "Georgia",
    fontSize: 42,
    lineHeight: 49,
    marginTop: 13,
  },
  body: { color: "#526477", fontSize: 16, lineHeight: 24, marginTop: 14 },
  actions: { gap: 12 },
  primaryButton: {
    minHeight: 54,
    borderRadius: 16,
    backgroundColor: "#007c73",
    alignItems: "center",
    justifyContent: "center",
  },
  primaryButtonText: { color: "#ffffff", fontSize: 16, fontWeight: "700" },
  secondaryButton: {
    minHeight: 54,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#d8d2c7",
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryButtonText: { color: "#102d48", fontSize: 16, fontWeight: "600" },
  statusCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    backgroundColor: "#efede7",
    borderRadius: 12,
    padding: 13,
    marginTop: 27,
  },
  statusDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#a6a19a" },
  statusDotOn: { backgroundColor: "#007c73" },
  statusText: { flex: 1, color: "#526477", fontSize: 12, lineHeight: 17 },
  note: {
    color: "#73808b",
    fontSize: 12,
    lineHeight: 18,
    marginTop: 15,
    textAlign: "center",
  },
});
