import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * The CSP allows only scripts that carry the request's nonce. A prerendered
 * page is built before any request exists, so its scripts have none, the
 * browser blocks them all, and the page looks fine but does nothing (#1371).
 *
 * Every page must therefore render per request. This walks from the root layout
 * to each page, lets the last file that sets `dynamic` win, and skips
 * `"use client"` files, whose segment config Next ignores. Next 15.5 is more
 * lenient: `force-dynamic` in the root layout holds even if a page below sets
 * something else. Such a page is still refused, since it asks to be prerendered.
 */

type Segment = { client: boolean; dynamic: string | undefined };

const LAYOUT = /^layout\.(tsx|ts|jsx|js)$/;
// `default` is what a parallel route renders in place of a page.
const PAGE = /^(page|default)\.(tsx|ts|jsx|js)$/;
// Built as the /_not-found page, directly under the root layout.
const ROOT_NOT_FOUND = /^not-found\.(tsx|ts|jsx|js)$/;

const UNREADABLE = "unreadable (export it as a plain string)";

function parseSegment(file: string, source: string): Segment {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const first = ast.statements[0];
  const client =
    !!first &&
    ts.isExpressionStatement(first) &&
    ts.isStringLiteral(first.expression) &&
    first.expression.text === "use client";

  let dynamic: string | undefined;
  for (const statement of ast.statements) {
    // A re-export can carry `dynamic` too. Its value is in another file, so
    // refuse it here instead of missing it.
    if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
      const clause = statement.exportClause;
      if (
        !clause ||
        (ts.isNamedExports(clause) && clause.elements.some((e) => e.name.text === "dynamic"))
      ) {
        dynamic = UNREADABLE;
      }
    }
    if (
      !ts.isVariableStatement(statement) ||
      !statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== "dynamic") continue;
      let value = declaration.initializer;
      while (value && (ts.isAsExpression(value) || ts.isSatisfiesExpression(value))) {
        value = value.expression;
      }
      dynamic = value && ts.isStringLiteralLike(value) ? value.text : UNREADABLE;
    }
  }
  return { client, dynamic };
}

const depth = (file: string) => file.split("/").length;

/** Pages not guaranteed to render per request. Paths are relative to `app/`. */
function pagesWithoutNonces(sources: Record<string, string>): string[] {
  const files = Object.keys(sources).sort();
  const failures: string[] = [];
  for (const page of files) {
    const dir = path.posix.dirname(page);
    const name = path.posix.basename(page);
    if (!PAGE.test(name) && !(dir === "." && ROOT_NOT_FOUND.test(name))) continue;

    const layouts = files
      .filter((file) => LAYOUT.test(path.posix.basename(file)))
      .filter((file) => {
        const layoutDir = path.posix.dirname(file);
        return layoutDir === "." || dir === layoutDir || dir.startsWith(`${layoutDir}/`);
      })
      .sort((a, b) => depth(a) - depth(b));

    let dynamic: string | undefined;
    let from = "no layout or page sets it";
    for (const file of [...layouts, page]) {
      const segment = parseSegment(file, sources[file]!);
      if (segment.client || segment.dynamic === undefined) continue;
      dynamic = segment.dynamic;
      from = `set in ${file}`;
    }
    if (dynamic !== "force-dynamic") failures.push(`${page}: ${dynamic ?? "auto"}, ${from}`);
  }
  return failures;
}

const PLAIN = "export default function X() { return null; }";
const CLIENT = `"use client";\n${PLAIN}`;
const withDynamic = (value: string, source = PLAIN) =>
  source.replace("export default", `export const dynamic = "${value}";\nexport default`);

describe("pages render per request so their scripts carry the CSP nonce", () => {
  it("holds for every page in app/", () => {
    const root = path.join(process.cwd(), "app");
    const sources: Record<string, string> = {};
    for (const entry of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      const name = path.basename(entry);
      if (LAYOUT.test(name) || PAGE.test(name) || ROOT_NOT_FOUND.test(name)) {
        sources[entry.split(path.sep).join("/")] = readFileSync(path.join(root, entry), "utf8");
      }
    }
    // Guards the scan itself: these must have been found.
    expect(Object.keys(sources)).toEqual(
      expect.arrayContaining(["layout.tsx", "not-found.tsx", "forgot-password/page.tsx"]),
    );

    const failures = pagesWithoutNonces(sources);
    expect(
      failures,
      `These pages can be prerendered, so the CSP would block all their scripts:\n${failures.join("\n")}`,
    ).toEqual([]);
  });

  it("flags server and client pages when nothing makes them dynamic", () => {
    expect(
      pagesWithoutNonces({
        "layout.tsx": PLAIN,
        "not-found.tsx": PLAIN,
        "server/page.tsx": PLAIN,
        "client/page.tsx": CLIENT,
        "ok/page.tsx": withDynamic("force-dynamic"),
      }),
    ).toEqual([
      "client/page.tsx: auto, no layout or page sets it",
      "not-found.tsx: auto, no layout or page sets it",
      "server/page.tsx: auto, no layout or page sets it",
    ]);
  });

  it("ignores the setting in a client page or layout, as Next does", () => {
    expect(
      pagesWithoutNonces({
        "layout.tsx": PLAIN,
        "a/page.tsx": withDynamic("force-dynamic", CLIENT),
        "b/layout.tsx": withDynamic("force-dynamic", CLIENT),
        "b/page.tsx": PLAIN,
      }),
    ).toHaveLength(2);
  });

  it("inherits from layouts, including for client pages, and lets the closest file win", () => {
    expect(
      pagesWithoutNonces({
        "layout.tsx": withDynamic("force-dynamic"),
        "not-found.tsx": PLAIN,
        "client/page.tsx": CLIENT,
        "a/layout.tsx": withDynamic("force-static"),
        "a/page.tsx": CLIENT,
        "a/fixed/page.tsx": withDynamic("force-dynamic"),
        "ab/page.tsx": PLAIN,
        "auto/page.tsx": withDynamic("auto"),
      }),
    ).toEqual([
      "a/page.tsx: force-static, set in a/layout.tsx",
      "auto/page.tsx: auto, set in auto/page.tsx",
    ]);
  });

  it("refuses a setting it cannot read", () => {
    const root = { "layout.tsx": withDynamic("force-dynamic") };
    for (const source of [
      'export { dynamic } from "./config";',
      'export * from "./config";',
      "export const dynamic = MODE;",
    ]) {
      expect(pagesWithoutNonces({ ...root, "x/page.tsx": source })).toHaveLength(1);
    }
    expect(
      pagesWithoutNonces({
        "layout.tsx": 'export const dynamic = "force-dynamic" as const;',
        "page.tsx": PLAIN,
      }),
    ).toEqual([]);
  });
});
