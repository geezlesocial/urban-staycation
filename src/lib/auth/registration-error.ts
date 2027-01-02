type RegistrationAuthError = {
  code?: string | undefined;
  message: string;
  status?: number | undefined;
};

export function registrationErrorMessage(error: RegistrationAuthError): string {
  const code = error.code?.toLowerCase() ?? "";
  const message = error.message.toLowerCase();

  if (
    code === "user_already_exists" ||
    code === "identity_already_exists" ||
    message.includes("user already registered") ||
    message.includes("already registered")
  ) {
    return "An account with this email already exists. Sign in or use Forgot your password.";
  }

  if (
    code.includes("rate_limit") ||
    code === "over_email_send_rate_limit" ||
    message.includes("rate limit")
  ) {
    return "Too many account or confirmation requests were made. Wait a while, then try again.";
  }

  if (code === "email_address_not_authorized") {
    return "This staging project's default email service can only send to Supabase organization members. Use an authorized staging address or configure custom SMTP before requesting confirmation.";
  }

  if (code === "signup_disabled" || message.includes("signups not allowed")) {
    return "Account creation is currently unavailable. Contact support for help.";
  }

  if (code === "email_address_invalid" || message.includes("invalid email")) {
    return "Enter a valid email address and try again.";
  }

  if (code === "weak_password" || message.includes("password should")) {
    return "This password does not meet the account service's security requirements. Choose a different password.";
  }

  if (
    code === "unexpected_failure" ||
    message.includes("database error saving new user") ||
    message.includes("database error creating new user")
  ) {
    return "The account service could not finish saving this registration. Try again later; if it continues, contact support with reference AUTH_REGISTRATION_FAILED.";
  }

  if (message.includes("failed to fetch") || message.includes("network")) {
    return "The account service could not be reached. Check your connection and try again.";
  }

  return "The account service could not complete registration. Check your details, then try signing in or resetting your password if you already have an account.";
}
