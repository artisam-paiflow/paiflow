import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PRIVACY_URL, PRIVACY_VERSION, TERMS_URL, TERMS_VERSION } from "@/lib/auth/terms";

// Each recorded version is the page's own "Last updated" date (#1293). Editing a
// page without bumping its version would record new accounts against text
// they never saw, so this fails until both change together.
describe("accepted Terms and Privacy versions", () => {
  it.each([
    ["terms.html", TERMS_VERSION, TERMS_URL],
    ["privacy.html", PRIVACY_VERSION, PRIVACY_URL],
  ])("homepage/%s is dated %s and linked by that name", (file, version, url) => {
    const page = readFileSync(join(process.cwd(), "homepage", file), "utf8");
    expect(page).toContain(`LAST UPDATED: ${version}`);
    expect(url.endsWith(`/${file}`)).toBe(true);
  });
});
