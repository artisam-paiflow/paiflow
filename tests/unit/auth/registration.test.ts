import { afterEach, describe, expect, it, vi } from "vitest";

const KEYS = [
  "ALLOW_PUBLIC_REGISTRATION",
  "GOOGLE_AUTH_ENABLED",
  "ALLOW_GOOGLE_REGISTRATION",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
];
afterEach(() => {
  for (const key of KEYS) delete process.env[key];
  vi.resetModules();
});

// Decides whether the login page links new people to Create account (#1293).
describe("newAccountsOpen", () => {
  it.each([
    [{ ALLOW_PUBLIC_REGISTRATION: "true" }, true],
    [{ GOOGLE_AUTH_ENABLED: "true", ALLOW_GOOGLE_REGISTRATION: "true" }, true],
    [{ GOOGLE_AUTH_ENABLED: "true" }, false],
    [{}, false],
  ] as [Record<string, string>, boolean][])("%o → %s", async (values, expected) => {
    Object.assign(process.env, values);
    if (values.GOOGLE_AUTH_ENABLED)
      Object.assign(process.env, {
        GOOGLE_CLIENT_ID: "local-test-id",
        GOOGLE_CLIENT_SECRET: "synthetic-test-only",
      });
    vi.resetModules();
    const { newAccountsOpen } = await import("@/lib/auth/registration");
    expect(newAccountsOpen()).toBe(expected);
  });
});
