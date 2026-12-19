import { afterEach, describe, expect, it, vi } from "vitest";
const KEYS = [
  "GOOGLE_AUTH_ENABLED",
  "ALLOW_GOOGLE_REGISTRATION",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "AUTH_URL",
  "GOOGLE_SIGNUP_REQUIRES_CODE",
];
afterEach(() => {
  for (const key of KEYS) delete process.env[key];
  vi.resetModules();
});
async function parse(values: Record<string, string> = {}) {
  Object.assign(process.env, values);
  vi.resetModules();
  return (await import("@/lib/env")).env();
}
describe("Google environment boundaries", () => {
  it("defaults both switches off without provider credentials", async () => {
    expect(await parse()).toMatchObject({
      GOOGLE_AUTH_ENABLED: false,
      ALLOW_GOOGLE_REGISTRATION: false,
      ALLOW_PUBLIC_REGISTRATION: false,
    });
  });
  it("requires an access code for new Google accounts unless switched off (#1293)", async () => {
    expect((await parse()).GOOGLE_SIGNUP_REQUIRES_CODE).toBe(true);
    expect(
      (await parse({ GOOGLE_SIGNUP_REQUIRES_CODE: "false" })).GOOGLE_SIGNUP_REQUIRES_CODE,
    ).toBe(false);
    expect((await parse({ GOOGLE_SIGNUP_REQUIRES_CODE: "true" })).GOOGLE_SIGNUP_REQUIRES_CODE).toBe(
      true,
    );
  });
  it.each(["", " ", "1", "0", "no", "off", "flase", "FALSE ", " False"])(
    "reads GOOGLE_SIGNUP_REQUIRES_CODE=%j fail-closed",
    async (value) => {
      const expected = value.trim().toLowerCase() !== "false";
      expect(
        (await parse({ GOOGLE_SIGNUP_REQUIRES_CODE: value })).GOOGLE_SIGNUP_REQUIRES_CODE,
      ).toBe(expected);
    },
  );
  it("requires credentials and refuses Google registration without availability", async () => {
    await expect(parse({ GOOGLE_AUTH_ENABLED: "true" })).rejects.toThrow("GOOGLE_CLIENT_ID");
    delete process.env.GOOGLE_AUTH_ENABLED;
    await expect(parse({ ALLOW_GOOGLE_REGISTRATION: "true" })).rejects.toThrow(
      "requires GOOGLE_AUTH_ENABLED",
    );
  });
  it("pins OAuth to a canonical secure origin", async () => {
    const credentials = {
      GOOGLE_AUTH_ENABLED: "true",
      GOOGLE_CLIENT_ID: "local-test-id",
      GOOGLE_CLIENT_SECRET: "synthetic-test-only",
    };
    for (const AUTH_URL of [
      "http://public.example",
      "https://u:p@app.example",
      "https://app.example/path",
      "https://app.example?x=1",
    ])
      await expect(parse({ ...credentials, AUTH_URL })).rejects.toThrow("HTTPS origin");
    expect(await parse({ ...credentials, AUTH_URL: "https://app.example" })).toMatchObject({
      GOOGLE_AUTH_ENABLED: true,
      ALLOW_PUBLIC_REGISTRATION: false,
    });
  });
});
