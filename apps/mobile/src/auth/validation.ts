export type AuthMode = "signin" | "signup";

export function validateEmail(email: string): string | null {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? null : "Enter a valid email address.";
}

export function validateCredentials(
  mode: AuthMode,
  email: string,
  password: string,
): string | null {
  const emailError = validateEmail(email);
  if (emailError) return emailError;
  if (!password) return "Enter your password.";
  if (mode === "signup" && password.length < 8) {
    return "Use at least 8 characters for your password.";
  }
  return null;
}

export function validateNewPassword(password: string): string | null {
  return password.length >= 8 ? null : "Use at least 8 characters for your password.";
}
