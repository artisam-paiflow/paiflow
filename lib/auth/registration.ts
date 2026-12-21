import { env } from "@/lib/env";

/** Whether a new person can create an account here: password registration, or
 * Google registration with Google sign-in available. Decides whether the login
 * page points new people to Create account (#1293). */
export function newAccountsOpen(): boolean {
  const config = env();
  return (
    config.ALLOW_PUBLIC_REGISTRATION ||
    (config.GOOGLE_AUTH_ENABLED && config.ALLOW_GOOGLE_REGISTRATION)
  );
}
