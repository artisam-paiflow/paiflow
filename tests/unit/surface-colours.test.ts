import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Tailwind drops a class for a colour that doesn't exist, which leaves the element transparent.
it("uses only bg-background-* colours that globals.css defines", () => {
  const css = readFileSync("app/globals.css", "utf8");
  const files = globSync("{app,components,lib}/**/*.{ts,tsx}");
  expect(files.length).toBeGreaterThan(100);
  const undefinedColours = files.flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(/\bbg-(background-[\w-]+)/g)]
      .filter(([, colour]) => !css.includes(`--color-${colour}:`))
      .map(([name]) => `${file}: ${name}`),
  );
  expect(undefinedColours).toEqual([]);
});
