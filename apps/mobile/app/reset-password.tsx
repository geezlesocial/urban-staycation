import { useState } from "react";
import { router } from "expo-router";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { supabase } from "@/src/auth/supabase";
import { validateNewPassword } from "@/src/auth/validation";

export default function ResetPasswordScreen() {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [isError, setIsError] = useState(false);

  const updatePassword = async () => {
    const validationError = validateNewPassword(password);
    if (validationError) {
      setFeedback(validationError);
      setIsError(true);
      return;
    }
    if (password !== confirmation) {
      setFeedback("The passwords do not match.");
      setIsError(true);
      return;
    }
    if (!supabase) {
      setFeedback("Account sign-in is not configured for this build.");
      setIsError(true);
      return;
    }

    setBusy(true);
    setFeedback("");
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      router.replace("/account");
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "The password could not be updated.");
      setIsError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.keyboard}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.card}>
            <Text style={styles.brand}>My Urban Staycation</Text>
            <Text style={styles.heading}>Choose a new password</Text>
            <Text style={styles.description}>
              Use at least eight characters to secure your account.
            </Text>
            <Text style={styles.label}>New password</Text>
            <TextInput
              accessibilityLabel="New password"
              autoCapitalize="none"
              autoComplete="new-password"
              onChangeText={setPassword}
              secureTextEntry
              style={styles.input}
              textContentType="newPassword"
              value={password}
            />
            <Text style={styles.label}>Confirm new password</Text>
            <TextInput
              accessibilityLabel="Confirm new password"
              autoCapitalize="none"
              autoComplete="new-password"
              onChangeText={setConfirmation}
              onSubmitEditing={() => void updatePassword()}
              returnKeyType="done"
              secureTextEntry
              style={styles.input}
              textContentType="newPassword"
              value={confirmation}
            />
            {feedback ? (
              <Text accessibilityRole="alert" style={[styles.feedback, isError && styles.error]}>
                {feedback}
              </Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void updatePassword()}
              style={[styles.button, busy && styles.disabled]}
            >
              {busy ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text style={styles.buttonText}>Update password</Text>
              )}
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: "#f8f7f3" },
  keyboard: { flex: 1 },
  content: { flexGrow: 1, justifyContent: "center", padding: 18 },
  card: {
    alignSelf: "center",
    width: "100%",
    maxWidth: 460,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "#e1ddd4",
    backgroundColor: "#ffffff",
    padding: 25,
  },
  brand: { color: "#102d48", fontFamily: "Georgia", fontSize: 17 },
  heading: { color: "#102d48", fontFamily: "Georgia", fontSize: 28, marginTop: 28 },
  description: { color: "#667686", fontSize: 14, lineHeight: 20, marginTop: 8 },
  label: { color: "#102d48", fontSize: 13, marginBottom: 7, marginTop: 19 },
  input: {
    minHeight: 50,
    borderWidth: 1,
    borderColor: "#d8d2c7",
    borderRadius: 12,
    paddingHorizontal: 13,
    color: "#102d48",
    backgroundColor: "#ffffff",
  },
  feedback: { color: "#087d76", fontSize: 13, lineHeight: 19, marginTop: 14 },
  error: { color: "#a53b32" },
  button: {
    minHeight: 52,
    borderRadius: 13,
    backgroundColor: "#007c73",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 22,
  },
  buttonText: { color: "#ffffff", fontSize: 15, fontWeight: "700" },
  disabled: { opacity: 0.5 },
});
