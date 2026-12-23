import { useEffect, useState } from "react";
import { router, useLocalSearchParams } from "expo-router";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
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

import { useAuth } from "@/src/auth/context";
import { authRedirectUrl, exchangeAuthorizationCode } from "@/src/auth/redirect";
import { supabase } from "@/src/auth/supabase";
import { validateCredentials, validateEmail, type AuthMode } from "@/src/auth/validation";

export default function AuthScreen() {
  const params = useLocalSearchParams<{ mode?: string }>();
  const { configured, user } = useAuth();
  const [mode, setMode] = useState<AuthMode>(params.mode === "signup" ? "signup" : "signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);

  useEffect(() => {
    if (user) router.replace("/account");
  }, [user]);

  const setFeedback = (text: string, error = false) => {
    setMessage(text);
    setIsError(error);
  };

  const submit = async () => {
    const validationMessage = validateCredentials(mode, email, password);
    if (validationMessage) {
      setFeedback(validationMessage, true);
      return;
    }
    if (!supabase) {
      setFeedback("Account sign-in is not configured for this build.", true);
      return;
    }

    setBusy(true);
    setFeedback("");
    try {
      const result =
        mode === "signin"
          ? await supabase.auth.signInWithPassword({ email: email.trim(), password })
          : await supabase.auth.signUp({
              email: email.trim(),
              password,
              options: { emailRedirectTo: authRedirectUrl() },
            });
      if (result.error) throw result.error;

      if (mode === "signup" && !result.data.session) {
        setFeedback("Check your email to confirm your account, then return here to sign in.");
      } else {
        router.replace("/account");
      }
    } catch (error) {
      setFeedback(
        error instanceof Error ? error.message : "Sign-in could not be completed. Try again.",
        true,
      );
    } finally {
      setBusy(false);
    }
  };

  const continueWithGoogle = async () => {
    if (!supabase) {
      setFeedback("Account sign-in is not configured for this build.", true);
      return;
    }

    setBusy(true);
    setFeedback("");
    try {
      const redirectTo = authRedirectUrl();
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo, skipBrowserRedirect: true },
      });
      if (error) throw error;
      if (!data.url) throw new Error("Google sign-in did not return an authorization link.");

      const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
      if (result.type === "success") {
        const code = Linking.parse(result.url).queryParams?.code;
        if (typeof code === "string") {
          await exchangeAuthorizationCode(code);
          router.replace("/account");
        } else {
          setFeedback("Google sign-in returned without an authorization code.", true);
        }
      } else if (result.type === "cancel" || result.type === "dismiss") {
        setFeedback("Google sign-in was cancelled.");
      }
    } catch (error) {
      setFeedback(
        error instanceof Error ? error.message : "Google sign-in could not be completed.",
        true,
      );
    } finally {
      setBusy(false);
    }
  };

  const changeMode = (next: AuthMode) => {
    setMode(next);
    setFeedback("");
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.keyboardView}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.card}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to home"
              onPress={() => router.replace("/")}
              style={styles.backButton}
            >
              <Text style={styles.backText}>‹ Home</Text>
            </Pressable>
            <Text style={styles.brand}>My Urban Staycation</Text>
            <Text style={styles.heading}>
              {mode === "signin" ? "Welcome back" : "Create your account"}
            </Text>
            <Text style={styles.subheading}>
              {mode === "signin"
                ? "Sign in to keep your stays and messages together."
                : "Save your stays and manage your bookings in one place."}
            </Text>

            <Pressable
              accessibilityRole="button"
              disabled={!configured || busy}
              onPress={continueWithGoogle}
              style={[styles.googleButton, (!configured || busy) && styles.disabledButton]}
            >
              <Text style={styles.googleMark}>G</Text>
              <Text style={styles.googleLabel}>Continue with Google</Text>
            </Pressable>

            <View style={styles.dividerRow}>
              <View style={styles.divider} />
              <Text style={styles.dividerText}>or with email</Text>
              <View style={styles.divider} />
            </View>

            <View style={styles.modeSwitch} accessibilityRole="tablist">
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: mode === "signin" }}
                onPress={() => changeMode("signin")}
                style={[styles.modeButton, mode === "signin" && styles.modeSelected]}
              >
                <Text style={[styles.modeText, mode === "signin" && styles.modeTextSelected]}>
                  Sign in
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: mode === "signup" }}
                onPress={() => changeMode("signup")}
                style={[styles.modeButton, mode === "signup" && styles.modeSelected]}
              >
                <Text style={[styles.modeText, mode === "signup" && styles.modeTextSelected]}>
                  Create account
                </Text>
              </Pressable>
            </View>

            <Text style={styles.label}>Email</Text>
            <TextInput
              accessibilityLabel="Email"
              autoCapitalize="none"
              autoComplete="email"
              autoCorrect={false}
              keyboardType="email-address"
              onChangeText={setEmail}
              placeholder="you@example.com"
              placeholderTextColor="#8c969e"
              returnKeyType="next"
              style={styles.input}
              textContentType="emailAddress"
              value={email}
            />

            <Text style={styles.label}>Password</Text>
            <View style={styles.passwordRow}>
              <TextInput
                accessibilityLabel="Password"
                autoCapitalize="none"
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                onChangeText={setPassword}
                onSubmitEditing={() => void submit()}
                placeholder="Enter your password"
                placeholderTextColor="#8c969e"
                returnKeyType="go"
                secureTextEntry={!showPassword}
                style={styles.passwordInput}
                textContentType={mode === "signin" ? "password" : "newPassword"}
                value={password}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={showPassword ? "Hide password" : "Show password"}
                accessibilityState={{ expanded: showPassword }}
                hitSlop={8}
                onPress={() => setShowPassword((visible) => !visible)}
                style={styles.showButton}
              >
                <Text style={styles.showText}>{showPassword ? "Hide" : "Show"}</Text>
              </Pressable>
            </View>

            {!configured && (
              <Text style={styles.setupHint}>
                Add the public Supabase URL and publishable key to enable account sign-in.
              </Text>
            )}
            {message ? (
              <Text accessibilityRole="alert" style={[styles.feedback, isError && styles.error]}>
                {message}
              </Text>
            ) : null}

            <Pressable
              accessibilityRole="button"
              disabled={!configured || busy}
              onPress={() => void submit()}
              style={[styles.primaryButton, (!configured || busy) && styles.disabledButton]}
            >
              {busy ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text style={styles.primaryButtonText}>
                  {mode === "signin" ? "Sign in" : "Create account"}
                </Text>
              )}
            </Pressable>
            {mode === "signin" ? (
              <Pressable
                accessibilityRole="button"
                disabled={!configured || busy || !email.trim()}
                onPress={async () => {
                  if (!supabase) return;
                  const emailError = validateEmail(email);
                  if (emailError) {
                    setFeedback(emailError, true);
                    return;
                  }
                  setBusy(true);
                  setFeedback("");
                  try {
                    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
                      redirectTo: authRedirectUrl(),
                    });
                    if (error) throw error;
                    setFeedback(
                      "If this email has an account, a password reset link is on its way.",
                    );
                  } catch (error) {
                    setFeedback(
                      error instanceof Error
                        ? error.message
                        : "The password reset email could not be sent.",
                      true,
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
                style={styles.forgotButton}
              >
                <Text style={styles.forgotText}>Forgot your password?</Text>
              </Pressable>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: "#f8f7f3" },
  keyboardView: { flex: 1 },
  scrollContent: { flexGrow: 1, justifyContent: "center", padding: 18 },
  card: {
    width: "100%",
    maxWidth: 460,
    alignSelf: "center",
    backgroundColor: "#ffffff",
    borderColor: "#e1ddd4",
    borderWidth: 1,
    borderRadius: 24,
    padding: 25,
  },
  backButton: { alignSelf: "flex-start", minHeight: 35, justifyContent: "center" },
  backText: { color: "#007c73", fontSize: 14, fontWeight: "600" },
  brand: { color: "#102d48", fontFamily: "Georgia", fontSize: 17, marginTop: 8 },
  heading: { color: "#102d48", fontFamily: "Georgia", fontSize: 29, marginTop: 26 },
  subheading: { color: "#667686", fontSize: 14, lineHeight: 20, marginTop: 7 },
  googleButton: {
    minHeight: 52,
    borderColor: "#d8d2c7",
    borderWidth: 1,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    marginTop: 24,
  },
  googleMark: { color: "#4285f4", fontSize: 19, fontWeight: "800" },
  googleLabel: { color: "#253747", fontSize: 14, fontWeight: "600" },
  dividerRow: { flexDirection: "row", alignItems: "center", gap: 10, marginVertical: 21 },
  divider: { height: 1, backgroundColor: "#e5e0d7", flex: 1 },
  dividerText: { color: "#73808b", fontSize: 12 },
  modeSwitch: {
    backgroundColor: "#f1efe9",
    borderRadius: 13,
    flexDirection: "row",
    padding: 4,
    marginBottom: 21,
  },
  modeButton: {
    flex: 1,
    minHeight: 41,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
  },
  modeSelected: { backgroundColor: "#ffffff", elevation: 1 },
  modeText: { color: "#526477", fontSize: 13 },
  modeTextSelected: { color: "#102d48", fontWeight: "600" },
  label: { color: "#102d48", fontSize: 13, marginBottom: 7, marginTop: 11 },
  input: {
    minHeight: 49,
    borderWidth: 1,
    borderColor: "#d8d2c7",
    borderRadius: 12,
    paddingHorizontal: 13,
    color: "#102d48",
    backgroundColor: "#ffffff",
  },
  passwordRow: {
    minHeight: 49,
    borderWidth: 1,
    borderColor: "#d8d2c7",
    borderRadius: 12,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#ffffff",
  },
  passwordInput: { flex: 1, paddingHorizontal: 13, paddingVertical: 12, color: "#102d48" },
  showButton: {
    paddingHorizontal: 14,
    minHeight: 42,
    alignItems: "center",
    justifyContent: "center",
  },
  showText: { color: "#007c73", fontSize: 13, fontWeight: "600" },
  setupHint: { color: "#667686", fontSize: 12, lineHeight: 17, marginTop: 12 },
  feedback: { color: "#087d76", fontSize: 13, lineHeight: 19, marginTop: 12 },
  error: { color: "#a53b32" },
  primaryButton: {
    minHeight: 52,
    borderRadius: 13,
    backgroundColor: "#007c73",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 18,
  },
  primaryButtonText: { color: "#ffffff", fontSize: 15, fontWeight: "700" },
  forgotButton: { alignSelf: "center", minHeight: 42, justifyContent: "center", marginTop: 5 },
  forgotText: { color: "#007c73", fontSize: 13 },
  disabledButton: { opacity: 0.5 },
});
