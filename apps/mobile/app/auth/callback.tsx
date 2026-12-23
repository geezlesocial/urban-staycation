import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";

import { firstString, exchangeAuthorizationCode } from "@/src/auth/redirect";

export default function AuthCallbackScreen() {
  const params = useLocalSearchParams<{
    code?: string | string[];
    error?: string | string[];
    error_description?: string | string[];
    type?: string | string[];
  }>();
  const [message, setMessage] = useState("");
  const code = firstString(params.code);
  const providerError = firstString(params.error_description) ?? firstString(params.error);
  const recovery = firstString(params.type) === "recovery";

  useEffect(() => {
    let active = true;
    if (providerError) {
      setMessage(providerError);
    } else if (code) {
      void exchangeAuthorizationCode(code)
        .then(() => {
          if (active) router.replace(recovery ? "/reset-password" : "/account");
        })
        .catch((error: unknown) => {
          if (active) {
            setMessage(error instanceof Error ? error.message : "Account verification failed.");
          }
        });
    } else {
      setMessage("This sign-in link is incomplete or has expired.");
    }
    return () => {
      active = false;
    };
  }, [code, providerError, recovery]);

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.content}>
        <Text style={styles.brand}>My Urban Staycation</Text>
        <Text style={styles.heading}>
          {message ? "Sign-in needs attention" : "Finishing sign-in"}
        </Text>
        {message ? (
          <>
            <Text accessibilityRole="alert" style={styles.message}>
              {message}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.replace("/auth")}
              style={styles.button}
            >
              <Text style={styles.buttonText}>Return to sign in</Text>
            </Pressable>
          </>
        ) : (
          <ActivityIndicator color="#007c73" style={styles.loader} />
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: "#f8f7f3" },
  content: { flex: 1, justifyContent: "center", padding: 28 },
  brand: { color: "#102d48", fontFamily: "Georgia", fontSize: 17 },
  heading: { color: "#102d48", fontFamily: "Georgia", fontSize: 29, marginTop: 25 },
  message: { color: "#526477", fontSize: 14, lineHeight: 21, marginTop: 12 },
  loader: { marginTop: 25 },
  button: {
    minHeight: 50,
    borderRadius: 13,
    backgroundColor: "#007c73",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 25,
  },
  buttonText: { color: "#ffffff", fontWeight: "700" },
});
