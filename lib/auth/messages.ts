export const resetRequestedMessage = "If this email has an account, a reset link has been sent. Check your inbox and spam folder. Open the newest link, enter and confirm a new password, then select Reset Password. Requesting or opening the link alone does not change your password. Wait at least 60 seconds before requesting another link.";
export const passwordUpdatedMessage = "Password updated. Sign in with your new password, and update any old password saved in your browser or password manager.";

export function authErrorMessage(message?: string) {
  if (!message) return null;
  if (message === "Invalid login credentials" || message === "invalid_credentials") {
    return "We could not sign you in with that email and password. Check your work email and use Show to check the password. If your browser filled an old password, replace it. If you are unsure, use Forgot password below.";
  }
  if (/For security purposes, you can only request this after|over_email_send_rate_limit|over_request_rate_limit|too many requests/i.test(message)) {
    return "Too many requests. Wait at least 60 seconds before trying again. If you already requested a reset link, check your inbox and use the newest email instead of requesting another.";
  }
  if (/otp_expired|token has expired|link is invalid or has expired|both auth code and code verifier should be non-empty/i.test(message)) {
    return "This reset link is expired, already used, or cannot be verified in this browser. Request a new link from Forgot password and open the newest email in the same browser where you requested it.";
  }
  return message;
}
