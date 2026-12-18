import { beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({
  tx: {
    googleSignupCode: { create: vi.fn(), findUnique: vi.fn() },
    googleSignupIntent: { create: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn() },
    googleIdentity: { findUnique: vi.fn() },
    user: { findFirst: vi.fn(), create: vi.fn() },
    auditLog: { create: vi.fn() },
  },
  config: {
    GOOGLE_AUTH_ENABLED: true,
    ALLOW_GOOGLE_REGISTRATION: true,
    GOOGLE_SIGNUP_REQUIRES_CODE: true,
  },
}));
vi.mock("@/lib/db", () => ({
  db: { ...h.tx, $transaction: async (fn: (tx: typeof h.tx) => unknown) => fn(h.tx) },
}));
vi.mock("@/lib/env", async (original) => {
  const module = await original<typeof import("@/lib/env")>();
  return { ...module, env: () => ({ ...module.env(), ...h.config }) };
});
vi.mock("@/lib/rate-limit", () => ({ rateLimit: async () => ({ ok: true }) }));
import {
  createGoogleSignupCode,
  createGoogleSignupIntent,
  signupHash,
  signupCodeStatus,
  GOOGLE_SIGNUP_INTENT_MS,
  GoogleSignupSchema,
} from "@/lib/auth/google-signup";
import { resolveGoogleUser } from "@/lib/auth/google";
import { PRIVACY_VERSION, TERMS_VERSION } from "@/lib/auth/terms";

const profile = { sub: "new-google-sub", email: "invited@example.com", email_verified: true };
function validCode() {
  return { id: "code-id", disabledAt: null, expiresAt: new Date(Date.now() + 86_400_000) };
}
function validIntent() {
  return {
    id: "intent-id",
    termsVersion: TERMS_VERSION,
    privacyVersion: PRIVACY_VERSION,
    expiresAt: new Date(Date.now() + GOOGLE_SIGNUP_INTENT_MS),
    code: validCode(),
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  h.config.GOOGLE_AUTH_ENABLED = true;
  h.config.ALLOW_GOOGLE_REGISTRATION = true;
  h.config.GOOGLE_SIGNUP_REQUIRES_CODE = true;
  h.tx.googleSignupCode.findUnique.mockResolvedValue(validCode());
  h.tx.googleSignupCode.create.mockImplementation(async ({ data }) => ({ id: "code-id", ...data }));
  h.tx.googleSignupIntent.findUnique.mockResolvedValue(validIntent());
  h.tx.googleSignupIntent.deleteMany.mockResolvedValue({ count: 1 });
  h.tx.googleIdentity.findUnique.mockResolvedValue(null);
  h.tx.user.findFirst.mockResolvedValue(null);
  h.tx.user.create.mockResolvedValue({ id: "new-user", role: "USER" });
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
  it("reuses the same invitation while issuing distinct single-use browser grants", async () => {
    const a = await createGoogleSignupIntent({ code: "shared-code", acceptTerms: true });
    const b = await createGoogleSignupIntent({ code: "shared-code", acceptTerms: true });
    expect(a).not.toBe(b);
    expect(h.tx.googleSignupCode.findUnique).toHaveBeenCalledWith({
      where: { codeHash: signupHash("shared-code") },
    });
    expect(h.tx.googleSignupIntent.create).toHaveBeenCalledTimes(2);
    expect(h.tx.googleSignupIntent.create.mock.calls[0]![0].data.tokenHash).toBe(signupHash(a));
    expect(h.tx.googleSignupCode.create).not.toHaveBeenCalled();
  });
  it.each(["missing", "unknown", "expired", "disabled"])(
    "rejects %s codes before OAuth",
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
      await expect(
        createGoogleSignupIntent({ code: kind === "missing" ? "" : "test", acceptTerms: true }),
      ).rejects.toThrow();
      expect(h.tx.googleSignupIntent.create).not.toHaveBeenCalled();
    },
  );
  it("treats exact expiry as expired and caps intent lifetime to invitation expiry", async () => {
    const now = new Date();
    expect(signupCodeStatus({ disabledAt: null, expiresAt: now }, now)).toBe("Expired");
    const expiresAt = new Date(Date.now() + 1000);
    h.tx.googleSignupCode.findUnique.mockResolvedValue({ ...validCode(), expiresAt });
    await createGoogleSignupIntent({ code: "test", acceptTerms: true });
    expect(h.tx.googleSignupIntent.create.mock.calls[0]![0].data.expiresAt).toEqual(expiresAt);
  });
  it("denies new users arriving directly through sign in without a grant", async () => {
    await expect(resolveGoogleUser(profile, profile.sub, null)).rejects.toThrow(
      "signup-code-required",
    );
    expect(h.tx.user.create).not.toHaveBeenCalled();
  });
  it.each(["tampered", "expired-intent", "expired-code", "disabled-code", "replayed"])(
    "blocks %s state before account creation",
    async (kind) => {
      const intent = validIntent();
      if (kind === "tampered") h.tx.googleSignupIntent.findUnique.mockResolvedValue(null);
      if (kind === "expired-intent") intent.expiresAt = new Date(0);
      if (kind === "expired-code") intent.code.expiresAt = new Date(0);
      if (kind === "disabled-code") Object.assign(intent.code, { disabledAt: new Date() });
      if (kind !== "tampered") h.tx.googleSignupIntent.findUnique.mockResolvedValue(intent);
      if (kind === "replayed") h.tx.googleSignupIntent.deleteMany.mockResolvedValue({ count: 0 });
      await expect(
        resolveGoogleUser(profile, profile.sub, null, undefined, "grant-token"),
      ).rejects.toThrow("signup-code-required");
      expect(h.tx.user.create).not.toHaveBeenCalled();
    },
  );
  it("consumes authorization before provisioning while preserving ordinary role and audience", async () => {
    await resolveGoogleUser(profile, profile.sub, null, undefined, "grant-token");
    expect(h.tx.googleSignupIntent.findUnique).toHaveBeenCalledWith({
      where: { tokenHash: signupHash("grant-token") },
      include: { code: true },
    });
    expect(h.tx.googleSignupIntent.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
      h.tx.user.create.mock.invocationCallOrder[0]!,
    );
    expect(h.tx.user.create.mock.calls[0]![0].data).toMatchObject({
      role: "USER",
      analyticsAudience: "EXTERNAL",
      passwordHash: null,
    });
  });
  it("persists an edited username in the grant and uses it at account creation", async () => {
    await createGoogleSignupIntent({
      code: "valid",
      username: "  chosen.name  ",
      acceptTerms: true,
    });
    expect(h.tx.googleSignupIntent.create.mock.calls[0]![0].data.username).toBe("chosen.name");
    h.tx.googleSignupIntent.findUnique.mockResolvedValue({
      ...validIntent(),
      username: "chosen.name",
    });
    await resolveGoogleUser(profile, profile.sub, null, undefined, "grant");
    expect(h.tx.user.create.mock.calls[0]![0].data.username).toBe("chosen.name");
  });
  it.each(["ab", "a".repeat(33), "<script>", "name@domain", "has space", 123])(
    "rejects invalid requested username %s before issuing a grant",
    async (username) => {
      await expect(
        createGoogleSignupIntent({ code: "valid", username, acceptTerms: true }),
      ).rejects.toThrow();
      expect(h.tx.googleSignupIntent.create).not.toHaveBeenCalled();
    },
  );
  it("uses the verified email prefix when the grant has no username", async () => {
    await resolveGoogleUser(profile, profile.sub, null, undefined, "grant");
    expect(h.tx.user.create.mock.calls[0]![0].data.username).toBe("invited");
  });
  it("allows existing linked users without codes, even with registration closed", async () => {
    const user = { id: "existing", isActive: true, role: "USER" };
    h.tx.googleIdentity.findUnique.mockResolvedValue({ user, userId: user.id });
    h.config.ALLOW_GOOGLE_REGISTRATION = false;
    expect(await resolveGoogleUser(profile, profile.sub, null)).toEqual(user);
    expect(h.tx.googleSignupIntent.findUnique).not.toHaveBeenCalled();
  });
  it("a valid code never overrides closed Google registration", async () => {
    h.config.ALLOW_GOOGLE_REGISTRATION = false;
    await expect(createGoogleSignupIntent({ code: "valid", acceptTerms: true })).rejects.toThrow(
      "closed",
    );
    await expect(
      resolveGoogleUser(profile, profile.sub, null, undefined, "valid-grant"),
    ).rejects.toThrow("registration-closed");
    expect(h.tx.user.create).not.toHaveBeenCalled();
  });
});
describe("Google sign-up without an access code (#1293)", () => {
  function codelessIntent() {
    return {
      id: "intent-id",
      codeId: null,
      termsVersion: TERMS_VERSION,
      privacyVersion: PRIVACY_VERSION,
      expiresAt: new Date(Date.now() + GOOGLE_SIGNUP_INTENT_MS),
      code: null,
    };
  }
  beforeEach(() => {
    h.config.GOOGLE_SIGNUP_REQUIRES_CODE = false;
  });
  it("issues a grant with no code and the full intent lifetime", async () => {
    const before = Date.now();
    const token = await createGoogleSignupIntent({ username: "tester.one", acceptTerms: true });
    const data = h.tx.googleSignupIntent.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ codeId: null, username: "tester.one" });
    expect(data.tokenHash).toBe(signupHash(token));
    expect(data.expiresAt.getTime()).toBeGreaterThanOrEqual(before + GOOGLE_SIGNUP_INTENT_MS);
    expect(h.tx.googleSignupCode.findUnique).not.toHaveBeenCalled();
  });
  it("ignores a code a stale form still sends instead of checking it", async () => {
    h.tx.googleSignupCode.findUnique.mockResolvedValue(null);
    await createGoogleSignupIntent({ code: "no-longer-shown", acceptTerms: true });
    expect(h.tx.googleSignupCode.findUnique).not.toHaveBeenCalled();
    expect(h.tx.googleSignupIntent.create.mock.calls[0]![0].data.codeId).toBeNull();
  });
  it("still refuses when Google registration is closed", async () => {
    h.config.ALLOW_GOOGLE_REGISTRATION = false;
    await expect(createGoogleSignupIntent({ acceptTerms: true })).rejects.toThrow("closed");
    expect(h.tx.googleSignupIntent.create).not.toHaveBeenCalled();
  });
  it("creates a wallet-signed-only account from a code-less grant", async () => {
    h.tx.googleSignupIntent.findUnique.mockResolvedValue(codelessIntent());
    await resolveGoogleUser(profile, profile.sub, null, undefined, "grant");
    expect(h.tx.user.create.mock.calls[0]![0].data).toMatchObject({
      role: "USER",
      walletSignedOnly: true,
    });
    expect(h.tx.auditLog.create.mock.calls[0]![0].data.metadata).toEqual({
      method: "google",
      accessCode: false,
    });
  });
  it("keeps accounts from a coded grant unrestricted", async () => {
    h.config.GOOGLE_SIGNUP_REQUIRES_CODE = true;
    await resolveGoogleUser(profile, profile.sub, null, undefined, "grant");
    expect(h.tx.user.create.mock.calls[0]![0].data.walletSignedOnly).toBe(false);
    expect(h.tx.auditLog.create.mock.calls[0]![0].data.metadata.accessCode).toBe(true);
  });
  it("voids a code-less grant once codes are required again", async () => {
    h.config.GOOGLE_SIGNUP_REQUIRES_CODE = true;
    h.tx.googleSignupIntent.findUnique.mockResolvedValue(codelessIntent());
    await expect(resolveGoogleUser(profile, profile.sub, null, undefined, "grant")).rejects.toThrow(
      "signup-code-required",
    );
    expect(h.tx.user.create).not.toHaveBeenCalled();
  });
  it("still sends a new user without any grant to finish signing up", async () => {
    await expect(resolveGoogleUser(profile, profile.sub, null)).rejects.toThrow(
      "signup-code-required",
    );
    expect(h.tx.user.create).not.toHaveBeenCalled();
  });
});
describe("access code required (default)", () => {
  it("rejects a request without a code, naming the code field", async () => {
    await expect(
      createGoogleSignupIntent({ username: "tester.one", acceptTerms: true }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { code: [expect.stringContaining("access code")] },
    });
    expect(h.tx.googleSignupIntent.create).not.toHaveBeenCalled();
  });
});
describe("Terms acceptance at Google sign-up (#1293)", () => {
  it.each([undefined, false, "true", 1])(
    "refuses acceptTerms=%s before issuing a grant",
    async (acceptTerms) => {
      await expect(createGoogleSignupIntent({ code: "valid", acceptTerms })).rejects.toThrow();
      expect(h.tx.googleSignupIntent.create).not.toHaveBeenCalled();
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
  it.each([true, false])(
    "stores both accepted versions on the grant (codes required: %s)",
    async (required) => {
      h.config.GOOGLE_SIGNUP_REQUIRES_CODE = required;
      await createGoogleSignupIntent({ code: "valid", acceptTerms: true });
      expect(h.tx.googleSignupIntent.create.mock.calls[0]![0].data).toMatchObject({
        termsVersion: TERMS_VERSION,
        privacyVersion: PRIVACY_VERSION,
      });
    },
  );
  it("records when and which version the new account accepted, with an audit entry", async () => {
    const before = Date.now();
    await resolveGoogleUser(profile, profile.sub, null, undefined, "grant");
    const data = h.tx.user.create.mock.calls[0]![0].data;
    expect(data.termsVersion).toBe(TERMS_VERSION);
    expect(data.privacyVersion).toBe(PRIVACY_VERSION);
    expect(data.termsAcceptedAt.getTime()).toBeGreaterThanOrEqual(before);
    const actions = h.tx.auditLog.create.mock.calls.map((call) => call[0].data);
    expect(actions).toContainEqual(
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
  it.each(["termsVersion", "privacyVersion"])(
    "sends a grant without %s (from before the Terms step) back to sign up",
    async (field) => {
      h.tx.googleSignupIntent.findUnique.mockResolvedValue({ ...validIntent(), [field]: null });
      await expect(
        resolveGoogleUser(profile, profile.sub, null, undefined, "grant"),
      ).rejects.toThrow("signup-code-required");
      expect(h.tx.user.create).not.toHaveBeenCalled();
    },
  );
  it("never asks existing linked users to accept again", async () => {
    const user = { id: "existing", isActive: true, role: "USER" };
    h.tx.googleIdentity.findUnique.mockResolvedValue({ user, userId: user.id });
    expect(await resolveGoogleUser(profile, profile.sub, null)).toEqual(user);
    expect(h.tx.auditLog.create).not.toHaveBeenCalled();
  });
});
