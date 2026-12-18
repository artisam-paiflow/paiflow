import { createHash } from "node:crypto";

/** Stable JSON digest for immutable publication evidence (not signatures).
 * Object keys are sorted at every level; array order is kept. Not server-only,
 * so ops scripts (`scripts/registry-retain.ts`) print the same ABI digest a
 * published flow-template version pins. */
export function contentHash(value: unknown): string {
  const canonical = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
    if (value !== null && typeof value === "object")
      return `{${Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`)
        .join(",")}}`;
    return JSON.stringify(value) ?? "null";
  };
  return createHash("sha256").update(canonical(value)).digest("hex");
}
