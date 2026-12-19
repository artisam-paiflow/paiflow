import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import {
  completeGoogleSignup,
  discardGooglePendingSignup,
  signupHash,
  GOOGLE_PENDING_COOKIE,
} from "@/lib/auth/google-signup";
import { env } from "@/lib/env";
import { AppError, withErrorHandler } from "@/lib/errors";
import { log } from "@/lib/log";
import { saveChallenge } from "@/lib/passkey/challenges";
import { clientIp, enforceRateLimit } from "@/lib/rate-limit";

const ATTEMPT_COOKIE =
  process.env.NODE_ENV === "production"
    ? "__Host-paiflow.google-code-attempt"
    : "paiflow.google-code-attempt";

/**
 * Completes a Google sign-up (#1293). Google has already confirmed the person
 * in the callback, which left this browser a pending sign-up cookie; here they
 * choose a username, accept the Terms and, while codes are on, give an access
 * code. The account is created and a single-use ticket returned, which the
 * client exchanges through the Credentials provider's `passkeyTicket` branch in
 * lib/auth.ts, as the sandbox and passkey logins do. No second Google trip.
 */
export async function POST(req: NextRequest) {
  const previous = req.cookies.get(ATTEMPT_COOKIE)?.value;
  const browser =
    previous && /^[a-f0-9]{64}$/.test(previous) ? previous : randomBytes(32).toString("hex");
  let finished = false;
  const response = await withErrorHandler(async () => {
    if (req.headers.get("origin") !== new URL(env().AUTH_URL).origin)
      throw new AppError("FORBIDDEN", "Use the configured signup page to sign up.");
    // A venue can share one IP. Tight browser budgets and a looser IP backstop
    // bound code guessing without blocking an entire hackathon after a few
    // signups.
    await enforceRateLimit({
      key: `google-signup-code-ip:${clientIp(req)}`,
      limit: 600,
      windowSeconds: 600,
      message: "Too many signup attempts. Try again in ten minutes.",
    });
    await enforceRateLimit({
      key: `google-signup-code-browser:${signupHash(browser)}`,
      limit: 10,
      windowSeconds: 600,
      message: "Too many signup attempts. Try again in ten minutes.",
    });
    if (await getSessionUser())
      throw new AppError("FORBIDDEN", "You are already signed in. Sign out to create an account.");
    let input: unknown;
    try {
      input = await req.json();
    } catch {
      throw new AppError("VALIDATION", "Enter your signup details to continue.");
    }
    let userId: string;
    try {
      userId = await completeGoogleSignup(req.cookies.get(GOOGLE_PENDING_COOKIE)?.value, input);
    } catch (error) {
      // An expired or used sign-up cannot be retried, and a conflict (this
      // Google account or its email already has an account) will not change:
      // drop it so the page offers Continue with Google again.
      if (error instanceof AppError && (error.code === "NOT_FOUND" || error.code === "CONFLICT")) {
        finished = true;
        if (error.code === "CONFLICT")
          await discardGooglePendingSignup(req.cookies.get(GOOGLE_PENDING_COOKIE)?.value);
      }
      throw error;
    }
    finished = true;
    // Same ticket shape and five-minute single-use store as /api/auth/sandbox.
    const ticket = `${userId}.${Date.now()}.${randomBytes(16).toString("hex")}`;
    try {
      await saveChallenge("ticket", ticket, userId);
    } catch (error) {
      // The account and its Google identity are committed, so Continue with
      // Google signs the person in; nothing needs rolling back.
      log.error({ err: error, userId }, "google signup: could not issue sign-in ticket");
      throw new AppError(
        "INTERNAL",
        "Your account was created, but we could not sign you in. Continue with Google to sign in.",
      );
    }
    return NextResponse.json({ data: { ticket } }, { status: 201 });
  });
  // Persist the browser budget even on invalid codes or throttled requests.
  response.cookies.set(ATTEMPT_COOKIE, browser, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 3600,
  });
  // A correctable error (taken username, wrong code) keeps the pending sign-up.
  if (finished)
    response.cookies.set(GOOGLE_PENDING_COOKIE, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
