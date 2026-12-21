import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { GoogleUsernameSchema, googleUsernameSuggestion } from "@/lib/auth/google-username";
import { PRIVACY_VERSION, TERMS_REQUIRED_MESSAGE, TERMS_VERSION } from "@/lib/auth/terms";

/** Holds the raw token of this browser's GooglePendingSignup row. */
export const GOOGLE_PENDING_COOKIE =
  process.env.NODE_ENV === "production"
    ? "__Host-paiflow.google-pending"
    : "paiflow.google-pending";
export const GOOGLE_PENDING_SIGNUP_MS = 10 * 60_000;
export const CreateGoogleSignupCodeSchema = z
  .object({
    label: z.string().trim().min(1).max(80),
    days: z.union([z.literal(1), z.literal(7), z.literal(30)]),
  })
  .strict();
/** The "Complete your signup" form, sent after Google has confirmed who the
 * person is. `code` is required only while `GOOGLE_SIGNUP_REQUIRES_CODE` is on;
 * completeGoogleSignup enforces that. Without a username the email prefix is
 * used. Accepting the Terms is always required. */
export const GoogleSignupSchema = z
  .object({
    code: z.string().trim().min(1).max(128).optional(),
    username: GoogleUsernameSchema.optional(),
    acceptTerms: z.literal(true, { error: TERMS_REQUIRED_MESSAGE }),
  })
  .strict();
export type GoogleSignup = z.infer<typeof GoogleSignupSchema>;
/** Whether a new Google account must redeem an access code (#1293). */
export function googleSignupRequiresCode(): boolean {
  return env().GOOGLE_SIGNUP_REQUIRES_CODE;
}
export function signupHash(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}
export function signupCodeStatus(
  code: { disabledAt: Date | null; expiresAt: Date },
  now = new Date(),
) {
  return code.disabledAt ? "Disabled" : code.expiresAt <= now ? "Expired" : "Active";
}
export const signupCodeSelect = {
  id: true,
  label: true,
  createdAt: true,
  expiresAt: true,
  disabledAt: true,
} as const;

export async function listGoogleSignupCodes(cursor?: string) {
  const rows = await db.googleSignupCode.findMany({
    select: signupCodeSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 101,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const data = rows.slice(0, 100);
  return { data, nextCursor: rows.length > 100 ? data[data.length - 1]!.id : null };
}

export async function createGoogleSignupCode(input: unknown) {
  const { label, days } = CreateGoogleSignupCodeSchema.parse(input);
  const code = randomBytes(16).toString("hex");
  const row = await db.googleSignupCode.create({
    data: {
      label,
      codeHash: signupHash(code),
      expiresAt: new Date(Date.now() + days * 86_400_000),
    },
    select: signupCodeSelect,
  });
  return { ...row, code };
}

const PENDING_EXPIRED =
  "Your Google sign-in has expired. Continue with Google again to create your account.";

/** Records a Google identity with no account yet and returns the raw token for
 * the browser's cookie. Called from the Google callback only, with a profile
 * Auth.js has validated, after resolveGoogleUser found no account. Any earlier
 * pending row for the same identity and every expired row are pruned. */
export async function createGooglePendingSignup(profile: { sub: string; email: string }) {
  const raw = randomBytes(32).toString("base64url");
  await db.$transaction([
    db.googlePendingSignup.deleteMany({
      where: {
        OR: [{ expiresAt: { lte: new Date() } }, { providerAccountId: profile.sub }],
      },
    }),
    db.googlePendingSignup.create({
      data: {
        tokenHash: signupHash(raw),
        providerAccountId: profile.sub,
        email: profile.email,
        expiresAt: new Date(Date.now() + GOOGLE_PENDING_SIGNUP_MS),
      },
    }),
  ]);
  return raw;
}

/** Deletes this browser's pending sign-up, if any. Called when the browser
 * signs in or out some other way, so a Google identity confirmed on a shared
 * computer cannot be turned into an account by the next person (#1293). */
export async function discardGooglePendingSignup(raw: string | undefined) {
  if (!raw) return;
  await db.googlePendingSignup.deleteMany({ where: { tokenHash: signupHash(raw) } });
}

/** For the Complete your signup page: the suggested username, or null when this
 * browser has no live pending sign-up and must continue with Google first. */
export async function pendingGoogleSignup(
  raw: string | undefined,
): Promise<{ suggestedUsername: string } | null> {
  if (!raw) return null;
  const row = await db.googlePendingSignup.findUnique({
    where: { tokenHash: signupHash(raw) },
    select: { email: true, expiresAt: true },
  });
  if (!row || row.expiresAt <= new Date()) return null;
  return { suggestedUsername: googleUsernameSuggestion(row.email) };
}

/** Creates the account for this browser's pending Google identity. Every check
 * runs in one serializable transaction that also consumes the pending row, so a
 * correctable error (taken username, wrong code, Terms) rolls the consumption
 * back and the person can fix it and resubmit. Returns the new user's id; the
 * caller signs them in. */
export async function completeGoogleSignup(raw: string | undefined, input: unknown) {
  if (!env().GOOGLE_AUTH_ENABLED || !env().ALLOW_GOOGLE_REGISTRATION)
    throw new AppError("FORBIDDEN", "New Google registrations are currently closed.");
  const parsed = GoogleSignupSchema.parse(input);
  if (!raw) throw new AppError("NOT_FOUND", PENDING_EXPIRED);
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await db.$transaction(
        async (tx) => {
          const pending = await tx.googlePendingSignup.findUnique({
            where: { tokenHash: signupHash(raw) },
          });
          if (!pending || pending.expiresAt <= new Date())
            throw new AppError("NOT_FOUND", PENDING_EXPIRED);
          // Any later error rolls this deletion back, so on its own it guards
          // nothing: serializable isolation plus the identity check below are
          // what stop two submissions creating two accounts. Keep both.
          const consumed = await tx.googlePendingSignup.deleteMany({
            where: { id: pending.id, expiresAt: { gt: new Date() } },
          });
          if (consumed.count !== 1) throw new AppError("NOT_FOUND", PENDING_EXPIRED);
          if (
            await tx.googleIdentity.findUnique({
              where: {
                provider_providerAccountId: {
                  provider: "google",
                  providerAccountId: pending.providerAccountId,
                },
              },
              select: { id: true },
            })
          )
            throw new AppError(
              "CONFLICT",
              "This Google account already has a Paiflow account. Sign in with Google instead.",
            );
          if (
            await tx.user.findFirst({
              where: { email: { equals: pending.email, mode: "insensitive" } },
              select: { id: true },
            })
          )
            throw new AppError(
              "CONFLICT",
              "An account already uses this email. Sign in to that account and link Google from Account settings.",
            );
          // Without a code requirement, any code a stale form still sends is
          // ignored: codes are neither shown nor checked, and the account is
          // limited instead.
          let codeId: string | null = null;
          if (googleSignupRequiresCode()) {
            if (!parsed.code)
              throw new AppError("VALIDATION", "Enter the access code from your organizer.", {
                code: ["Enter the access code from your organizer."],
              });
            const code = await tx.googleSignupCode.findUnique({
              where: { codeHash: signupHash(parsed.code) },
            });
            if (!code)
              throw new AppError(
                "VALIDATION",
                "This code is not valid. Check it or ask your organizer for a code.",
                { code: ["This code is not valid. Check it or ask your organizer for a code."] },
              );
            const status = signupCodeStatus(code);
            if (status !== "Active") {
              const message = `This code is ${status.toLowerCase()}. Ask your organizer for a new code.`;
              throw new AppError("VALIDATION", message, { code: [message] });
            }
            codeId = code.id;
          }
          let username: string;
          if (parsed.username) {
            // A name the person typed is never silently changed.
            if (
              await tx.user.findFirst({
                where: { username: { equals: parsed.username, mode: "insensitive" } },
                select: { id: true },
              })
            )
              throw new AppError("VALIDATION", "This username is taken. Choose another.", {
                username: ["This username is taken. Choose another."],
              });
            username = parsed.username;
          } else {
            const preferred = googleUsernameSuggestion(pending.email);
            const occupied = await tx.user.findFirst({
              where: { username: { equals: preferred, mode: "insensitive" } },
              select: { id: true },
            });
            username = occupied
              ? `${preferred.slice(0, 25)}-${randomUUID().replaceAll("-", "").slice(0, 6)}`
              : preferred;
          }
          const user = await tx.user.create({
            data: {
              username,
              email: pending.email,
              passwordHash: null,
              role: "USER",
              // No access code vouched for this account (#1293): limit it to
              // pipelines its own wallet signs, like a sandbox session.
              walletSignedOnly: !codeId,
              termsAcceptedAt: new Date(),
              termsVersion: TERMS_VERSION,
              privacyVersion: PRIVACY_VERSION,
              analyticsAudience: "EXTERNAL",
              googleIdentities: {
                create: { provider: "google", providerAccountId: pending.providerAccountId },
              },
            },
            select: { id: true },
          });
          await tx.auditLog.create({
            data: {
              userId: user.id,
              action: "USER_REGISTER",
              metadata: { method: "google", accessCode: Boolean(codeId) },
            },
          });
          await tx.auditLog.create({
            data: {
              userId: user.id,
              action: "TERMS_ACCEPTED",
              metadata: {
                termsVersion: TERMS_VERSION,
                privacyVersion: PRIVACY_VERSION,
                method: "google",
              },
            },
          });
          return user.id;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      // Everything rolls back before a retry: competing requests can never leave
      // a user without its identity or consume a pending row twice.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ["P2002", "P2034"].includes(error.code) &&
        attempt < 3
      )
        continue;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
        throw new AppError("CONFLICT", "Could not create this account. Try again.");
      throw error;
    }
  }
  throw new AppError("CONFLICT", "Could not create this account. Try again.");
}
