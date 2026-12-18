import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  delete process.env.FEATURE_PRIVATE_TEMPLATES_UI_ENABLED;
  vi.resetModules();
});

async function enabled(value?: string) {
  if (value === undefined) delete process.env.FEATURE_PRIVATE_TEMPLATES_UI_ENABLED;
  else process.env.FEATURE_PRIVATE_TEMPLATES_UI_ENABLED = value;
  vi.resetModules();
  return (await import("@/lib/features")).privateTemplatesUiEnabled();
}

// UI-only switch for the private templates screens; same reading as the other
// FEATURE_*_ENABLED switches: unset or blank is on, a typo is off.
describe("privateTemplatesUiEnabled", () => {
  it.each([
    [undefined, true],
    ["", true],
    ["true", true],
    ["false", false],
    ["0", false],
    ["flase", false],
  ])("FEATURE_PRIVATE_TEMPLATES_UI_ENABLED=%j → %s", async (value, expected) => {
    expect(await enabled(value)).toBe(expected);
  });
});
