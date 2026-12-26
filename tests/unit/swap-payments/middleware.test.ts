/** Who reaches the public protected-swap routes (#1334). Their guards are in app-path.test.ts. */
import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("next-auth", () => ({ default: () => ({ auth: (fn: unknown) => fn }) }));
vi.mock("@/auth.config", () => ({ authConfig: {} }));
import middleware from "@/middleware";

type Session = { user: { id: string; role: string } } | null;
const run = middleware as unknown as (req: NextRequest & { auth: Session }) => Response;
const base = "/api/deployments/11111111-1111-4111-8111-111111111111/protected-swap";
const status = (path: string, auth: Session = null) =>
  run(Object.assign(new NextRequest(`https://paiflow.test${path}`, { method: "POST" }), { auth }))
    .status;
const session = (role: string) => ({ user: { id: "u", role } });

describe("protected swap routes in the middleware", () => {
  it.each(["prepare", "submit"])("%s is open with no login", (route) => {
    expect(status(`${base}/${route}`)).toBe(200);
  });
  it.each(["prepare", "submit"])("%s is open to a sandbox session", (route) => {
    expect(status(`${base}/${route}`, session("SANDBOX"))).toBe(200);
  });
  it.each(["", "/prepare/more", "/reconcile", "/prepared", "/PREPARE"])(
    "the sibling path %j is not",
    (suffix) => {
      expect(status(`${base}${suffix}`)).toBe(401);
      expect(status(`${base}${suffix}`, session("SANDBOX"))).toBe(403);
    },
  );
});
