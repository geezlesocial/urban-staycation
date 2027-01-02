import { useEffect, useState } from "react";
import { router } from "expo-router";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useAuth } from "@/src/auth/context";
import { supabase } from "@/src/auth/supabase";

export default function AccountScreen() {
  const { ready, user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (ready && !user) router.replace("/auth");
  }, [ready, user]);

  const signOut = async () => {
    if (!supabase) return;
    setBusy(true);
    setError("");
    const { error: signOutError } = await supabase.auth.signOut();
    setBusy(false);
    if (signOutError) setError("We could not sign you out. Please try again.");
    else router.replace("/");
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.content}>
        <Text style={styles.brand}>My Urban Staycation</Text>
        <Text style={styles.heading}>Your account</Text>
        {!ready ? (
          <ActivityIndicator color="#007c73" style={styles.loader} />
        ) : (
          <>
            <Text style={styles.body}>Signed in as</Text>
            <Text style={styles.email}>{user?.email ?? ""}</Text>
            <Text style={styles.note}>
              Your authenticated mobile session is stored using the device secure store. Booking and
              payment actions will be added after their service checks pass.
            </Text>
            {error ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void signOut()}
              style={styles.button}
            >
              {busy ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text style={styles.buttonText}>Sign out</Text>
              )}
            </Pressable>
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: "#f8f7f3" },
  content: { flex: 1, justifyContent: "center", padding: 28 },
  brand: { color: "#102d48", fontFamily: "Georgia", fontSize: 17 },
  heading: { color: "#102d48", fontFamily: "Georgia", fontSize: 32, marginTop: 26 },
  body: { color: "#667686", fontSize: 14, marginTop: 22 },
  email: { color: "#102d48", fontSize: 17, fontWeight: "600", marginTop: 5 },
  note: { color: "#667686", fontSize: 13, lineHeight: 20, marginTop: 16 },
  loader: { marginTop: 24 },
  error: { color: "#a53b32", marginTop: 14 },
  button: {
    minHeight: 52,
    borderRadius: 13,
    backgroundColor: "#007c73",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 28,
  },
  buttonText: { color: "#ffffff", fontSize: 15, fontWeight: "700" },
});
