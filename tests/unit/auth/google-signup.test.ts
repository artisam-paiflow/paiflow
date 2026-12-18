import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({
  tx: {
    googleSignupCode: { create: vi.fn(), findUnique: vi.fn() },
    googlePendingSignup: { create: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn() },
    googleIdentity: { findUnique: vi.fn() },
    user: { findFirst: vi.fn(), create: vi.fn() },
    auditLog: { create: vi.fn() },
  },
  transactions: 0,
  config: {
    GOOGLE_AUTH_ENABLED: true,
    ALLOW_GOOGLE_REGISTRATION: true,
    GOOGLE_SIGNUP_REQUIRES_CODE: true,
  },
}));
vi.mock("@/lib/db", () => ({
  db: {
    ...h.tx,
    $transaction: async (arg: unknown) => {
      h.transactions += 1;
      return typeof arg === "function" ? arg(h.tx) : Promise.all(arg as Promise<unknown>[]);
    },
  },
}));
vi.mock("@/lib/env", async (original) => {
  const module = await original<typeof import("@/lib/env")>();
  return { ...module, env: () => ({ ...module.env(), ...h.config }) };
});
vi.mock("@/lib/rate-limit", () => ({ rateLimit: async () => ({ ok: true }) }));
import { resolveGoogleUser } from "@/lib/auth/google";
import {
  completeGoogleSignup,
  createGooglePendingSignup,
  createGoogleSignupCode,
  discardGooglePendingSignup,
  pendingGoogleSignup,
  signupCodeStatus,
  signupHash,
  GOOGLE_PENDING_SIGNUP_MS,
  GoogleSignupSchema,
} from "@/lib/auth/google-signup";
import { PRIVACY_VERSION, TERMS_VERSION } from "@/lib/auth/terms";

const profile = { sub: "new-google-sub", email: "invited@example.com", email_verified: true };
function validCode() {
  return { id: "code-id", disabledAt: null, expiresAt: new Date(Date.now() + 86_400_000) };
}
function validPending() {
  return {
    id: "pending-id",
    providerAccountId: profile.sub,
    email: profile.email,
    expiresAt: new Date(Date.now() + GOOGLE_PENDING_SIGNUP_MS),
  };
}
const form = { code: "valid", username: "chosen.name", acceptTerms: true };
beforeEach(() => {
  vi.resetAllMocks();
  h.transactions = 0;
  h.config.GOOGLE_AUTH_ENABLED = true;
  h.config.ALLOW_GOOGLE_REGISTRATION = true;
  h.config.GOOGLE_SIGNUP_REQUIRES_CODE = true;
  h.tx.googleSignupCode.findUnique.mockResolvedValue(validCode());
  h.tx.googleSignupCode.create.mockImplementation(async ({ data }) => ({ id: "code-id", ...data }));
  h.tx.googlePendingSignup.findUnique.mockResolvedValue(validPending());
  h.tx.googlePendingSignup.deleteMany.mockResolvedValue({ count: 1 });
  h.tx.googlePendingSignup.create.mockResolvedValue({});
  h.tx.googleIdentity.findUnique.mockResolvedValue(null);
  h.tx.user.findFirst.mockResolvedValue(null);
  h.tx.user.create.mockResolvedValue({ id: "new-user" });
});

describe("Google reusable signup invitations", () => {
  it.each([1, 7, 30])("creates a private random code expiring after %i days", async (days) => {
    const before = Date.now();
    const result = await createGoogleSignupCode({ label: "Hackathon", days });
    expect(result.code).toMatch(/^[0-9a-f]{32}$/);
    const data = h.tx.googleSignupCode.create.mock.calls[0]![0].data;
    expect(data.codeHash).toBe(signupHash(result.code));
    expect(data).not.toHaveProperty("code");
    expect(data.expiresAt.getTime()).toBeGreaterThanOrEqual(before + days * 86_400_000);
    expect(data.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + days * 86_400_000);
  });
  it("rejects unsupported expiry choices", async () => {
    await expect(createGoogleSignupCode({ label: "Hackathon", days: 2 })).rejects.toThrow();
    expect(h.tx.googleSignupCode.create).not.toHaveBeenCalled();
  });
  it("treats exact expiry as expired", () => {
    const now = new Date();
    expect(signupCodeStatus({ disabledAt: null, expiresAt: now }, now)).toBe("Expired");
  });
});

describe("the Google callback for an identity with no account (#1293)", () => {
  it("reports it without creating anything, so the callback can record it as pending", async () => {
    await expect(resolveGoogleUser(profile, profile.sub, null)).rejects.toThrow(
      "signup-code-required",
    );
    expect(h.tx.user.create).not.toHaveBeenCalled();
  });
  it("lets an existing linked user sign in, even with registration closed", async () => {
    const user = { id: "existing", isActive: true, role: "USER" };
    h.tx.googleIdentity.findUnique.mockResolvedValue({ user, userId: user.id });
    h.config.ALLOW_GOOGLE_REGISTRATION = false;
    expect(await resolveGoogleUser(profile, profile.sub, null)).toEqual(user);
    expect(h.tx.auditLog.create).not.toHaveBeenCalled();
  });
  it("refuses a new identity while registration is closed", async () => {
    h.config.ALLOW_GOOGLE_REGISTRATION = false;
    await expect(resolveGoogleUser(profile, profile.sub, null)).rejects.toThrow(
      "registration-closed",
    );
  });
  it("refuses a new identity whose email another account already uses", async () => {
    h.tx.user.findFirst.mockResolvedValue({ id: "someone" });
    await expect(resolveGoogleUser(profile, profile.sub, null)).rejects.toThrow("email-conflict");
  });
});

describe("recording a pending sign-up", () => {
  it("stores only a hash of a fresh random token, with the confirmed identity, for ten minutes", async () => {
    const before = Date.now();
    const a = await createGooglePendingSignup({ sub: profile.sub, email: profile.email });
    const b = await createGooglePendingSignup({ sub: profile.sub, email: profile.email });
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const data = h.tx.googlePendingSignup.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({
      tokenHash: signupHash(a),
      providerAccountId: profile.sub,
      email: profile.email,
    });
    expect(JSON.stringify(data)).not.toContain(a);
    expect(data.expiresAt.getTime()).toBeGreaterThanOrEqual(before + GOOGLE_PENDING_SIGNUP_MS);
    expect(data.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + GOOGLE_PENDING_SIGNUP_MS);
  });
  it("replaces an earlier pending sign-up for the same identity and prunes expired ones", async () => {
    await createGooglePendingSignup({ sub: profile.sub, email: profile.email });
    const where = h.tx.googlePendingSignup.deleteMany.mock.calls[0]![0].where;
    expect(where.OR).toContainEqual({ providerAccountId: profile.sub });
    expect(where.OR).toContainEqual({ expiresAt: { lte: expect.any(Date) } });
    expect(h.tx.googlePendingSignup.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
      h.tx.googlePendingSignup.create.mock.invocationCallOrder[0]!,
    );
  });
});

describe("ending a pending sign-up", () => {
  it("deletes it by the hash of the browser's token", async () => {
    await discardGooglePendingSignup("raw");
    expect(h.tx.googlePendingSignup.deleteMany).toHaveBeenCalledWith({
      where: { tokenHash: signupHash("raw") },
    });
  });
  it("does nothing without a token", async () => {
    await discardGooglePendingSignup(undefined);
    expect(h.tx.googlePendingSignup.deleteMany).not.toHaveBeenCalled();
  });
});

describe("the Complete your signup page's lookup", () => {
  it("suggests the email prefix for a live pending sign-up", async () => {
    expect(await pendingGoogleSignup("raw")).toEqual({ suggestedUsername: "invited" });
    expect(h.tx.googlePendingSignup.findUnique).toHaveBeenCalledWith({
      where: { tokenHash: signupHash("raw") },
      select: { email: true, expiresAt: true },
    });
  });
  it.each(["no cookie", "unknown", "expired"])("returns null for %s", async (kind) => {
    if (kind === "unknown") h.tx.googlePendingSignup.findUnique.mockResolvedValue(null);
    if (kind === "expired")
      h.tx.googlePendingSignup.findUnique.mockResolvedValue({
        ...validPending(),
        expiresAt: new Date(),
      });
    expect(await pendingGoogleSignup(kind === "no cookie" ? undefined : "raw")).toBeNull();
  });
});

describe("completing a Google sign-up", () => {
  it("creates an ordinary account from the pending identity, consuming it first", async () => {
    expect(await completeGoogleSignup("raw", form)).toBe("new-user");
    expect(h.tx.googlePendingSignup.findUnique).toHaveBeenCalledWith({
      where: { tokenHash: signupHash("raw") },
    });
    expect(h.tx.googlePendingSignup.deleteMany).toHaveBeenCalledWith({
      where: { id: "pending-id", expiresAt: { gt: expect.any(Date) } },
    });
    expect(h.tx.googlePendingSignup.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
      h.tx.user.create.mock.invocationCallOrder[0]!,
    );
    expect(h.tx.user.create.mock.calls[0]![0].data).toMatchObject({
      username: "chosen.name",
      email: profile.email,
      role: "USER",
      analyticsAudience: "EXTERNAL",
      passwordHash: null,
      googleIdentities: { create: { provider: "google", providerAccountId: profile.sub } },
    });
  });
  it("refuses while Google registration is closed, before reading anything", async () => {
    h.config.ALLOW_GOOGLE_REGISTRATION = false;
    await expect(completeGoogleSignup("raw", form)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.tx.googlePendingSignup.findUnique).not.toHaveBeenCalled();
  });
  it.each(["no cookie", "unknown", "expired", "replayed"])(
    "treats a %s pending sign-up as expired and creates nothing",
    async (kind) => {
      if (kind === "unknown") h.tx.googlePendingSignup.findUnique.mockResolvedValue(null);
      if (kind === "expired")
        h.tx.googlePendingSignup.findUnique.mockResolvedValue({
          ...validPending(),
          expiresAt: new Date(0),
        });
      if (kind === "replayed") h.tx.googlePendingSignup.deleteMany.mockResolvedValue({ count: 0 });
      await expect(
        completeGoogleSignup(kind === "no cookie" ? undefined : "raw", form),
      ).rejects.toMatchObject({ code: "NOT_FOUND", message: expect.stringContaining("expired") });
      expect(h.tx.user.create).not.toHaveBeenCalled();
    },
  );
  it("refuses an identity that gained an account meanwhile", async () => {
    h.tx.googleIdentity.findUnique.mockResolvedValue({ id: "identity" });
    await expect(completeGoogleSignup("raw", form)).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("Sign in with Google"),
    });
    expect(h.tx.user.create).not.toHaveBeenCalled();
  });
  it("refuses an email another account took meanwhile", async () => {
    h.tx.user.findFirst.mockResolvedValueOnce({ id: "someone" });
    await expect(completeGoogleSignup("raw", form)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.tx.user.create).not.toHaveBeenCalled();
  });
  it("names a taken username instead of changing it", async () => {
    h.tx.user.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "someone" });
    await expect(completeGoogleSignup("raw", form)).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { username: ["This username is taken. Choose another."] },
    });
    expect(h.tx.user.create).not.toHaveBeenCalled();
  });
  it("uses the email prefix without a username, adding a suffix if it is taken", async () => {
    await completeGoogleSignup("raw", { code: "valid", acceptTerms: true });
    expect(h.tx.user.create.mock.calls[0]![0].data.username).toBe("invited");
    h.tx.user.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "someone" });
    await completeGoogleSignup("raw", { code: "valid", acceptTerms: true });
    expect(h.tx.user.create.mock.calls[1]![0].data.username).toMatch(/^invited-[0-9a-f]{6}$/);
  });
  it.each(["ab", "a".repeat(33), "<script>", "name@domain", "has space", 123])(
    "rejects invalid username %s before reading anything",
    async (username) => {
      await expect(completeGoogleSignup("raw", { ...form, username })).rejects.toThrow();
      expect(h.tx.googlePendingSignup.findUnique).not.toHaveBeenCalled();
    },
  );
  it("rejects unknown fields", async () => {
    await expect(completeGoogleSignup("raw", { ...form, role: "ADMIN" })).rejects.toThrow();
    expect(h.tx.user.create).not.toHaveBeenCalled();
  });
  it("retries a serialization failure and creates the account once", async () => {
    h.tx.user.create
      .mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError("conflict", { code: "P2034", clientVersion: "x" }),
      )
      .mockResolvedValueOnce({ id: "new-user" });
    expect(await completeGoogleSignup("raw", form)).toBe("new-user");
    expect(h.transactions).toBe(2);
  });
});

describe("access codes at completion", () => {
  it("rejects a missing code, naming the code field", async () => {
    await expect(
      completeGoogleSignup("raw", { username: "tester.one", acceptTerms: true }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { code: [expect.stringContaining("access code")] },
    });
    expect(h.tx.user.create).not.toHaveBeenCalled();
  });
  it.each(["unknown", "expired", "disabled"])(
    "rejects %s codes on the code field",
    async (kind) => {
      if (kind === "unknown") h.tx.googleSignupCode.findUnique.mockResolvedValue(null);
      if (kind === "expired")
        h.tx.googleSignupCode.findUnique.mockResolvedValue({
          ...validCode(),
          expiresAt: new Date(0),
        });
      if (kind === "disabled")
        h.tx.googleSignupCode.findUnique.mockResolvedValue({
          ...validCode(),
          disabledAt: new Date(),
        });
      await expect(completeGoogleSignup("raw", form)).rejects.toMatchObject({
        code: "VALIDATION",
        fields: { code: [expect.any(String)] },
      });
      expect(h.tx.user.create).not.toHaveBeenCalled();
    },
  );
  it("looks codes up by hash and keeps coded accounts unrestricted", async () => {
    await completeGoogleSignup("raw", form);
    expect(h.tx.googleSignupCode.findUnique).toHaveBeenCalledWith({
      where: { codeHash: signupHash("valid") },
    });
    expect(h.tx.user.create.mock.calls[0]![0].data.walletSignedOnly).toBe(false);
    expect(h.tx.auditLog.create.mock.calls[0]![0].data.metadata).toEqual({
      method: "google",
      accessCode: true,
    });
  });
});

describe("Google sign-up without an access code (#1293)", () => {
  beforeEach(() => {
    h.config.GOOGLE_SIGNUP_REQUIRES_CODE = false;
  });
  it("creates a wallet-signed-only account", async () => {
    await completeGoogleSignup("raw", { username: "tester.one", acceptTerms: true });
    expect(h.tx.user.create.mock.calls[0]![0].data).toMatchObject({
      role: "USER",
      walletSignedOnly: true,
    });
    expect(h.tx.auditLog.create.mock.calls[0]![0].data.metadata).toEqual({
      method: "google",
      accessCode: false,
    });
  });
  it("ignores a code a stale form still sends instead of checking it", async () => {
    h.tx.googleSignupCode.findUnique.mockResolvedValue(null);
    await completeGoogleSignup("raw", form);
    expect(h.tx.googleSignupCode.findUnique).not.toHaveBeenCalled();
    expect(h.tx.user.create.mock.calls[0]![0].data.walletSignedOnly).toBe(true);
  });
});

describe("Terms acceptance at Google sign-up (#1293)", () => {
  it.each([undefined, false, "true", 1])(
    "refuses acceptTerms=%s before reading anything",
    async (acceptTerms) => {
      await expect(completeGoogleSignup("raw", { ...form, acceptTerms })).rejects.toThrow();
      expect(h.tx.googlePendingSignup.findUnique).not.toHaveBeenCalled();
    },
  );
  it("names the acceptTerms field so the form can show it", () => {
    const result = GoogleSignupSchema.safeParse({ code: "valid" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: ["acceptTerms"],
      message: "Accept the Terms of Service and Privacy Policy to continue.",
    });
  });
  it("records when and which version the new account accepted, with an audit entry", async () => {
    const before = Date.now();
    await completeGoogleSignup("raw", form);
    const data = h.tx.user.create.mock.calls[0]![0].data;
    expect(data.termsVersion).toBe(TERMS_VERSION);
    expect(data.privacyVersion).toBe(PRIVACY_VERSION);
    expect(data.termsAcceptedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(h.tx.auditLog.create.mock.calls.map((call) => call[0].data)).toContainEqual(
      expect.objectContaining({
        userId: "new-user",
        action: "TERMS_ACCEPTED",
        metadata: {
          termsVersion: TERMS_VERSION,
          privacyVersion: PRIVACY_VERSION,
          method: "google",
        },
      }),
    );
  });
});
