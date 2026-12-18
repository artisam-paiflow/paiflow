import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const h = vi.hoisted(() => ({
  require: vi.fn(),
  session: vi.fn(),
  limit: vi.fn(),
  writeLimit: vi.fn(),
  audit: vi.fn(),
  complete: vi.fn(),
  discard: vi.fn(),
  save: vi.fn(),
  create: vi.fn(),
  list: vi.fn(),
  disable: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireSession: h.require, getSessionUser: h.session }));
vi.mock("@/lib/db", () => ({ db: { googleSignupCode: { findMany: h.list, update: h.disable } } }));
vi.mock("@/lib/auth/google-signup", async (original) => {
  const module = await original<typeof import("@/lib/auth/google-signup")>();
  return {
    ...module,
    completeGoogleSignup: h.complete,
    discardGooglePendingSignup: h.discard,
    createGoogleSignupCode: h.create,
  };
});
vi.mock("@/lib/passkey/challenges", () => ({ saveChallenge: h.save }));
vi.mock("@/lib/rate-limit", () => ({ clientIp: () => "192.0.2.1", enforceRateLimit: h.limit }));
vi.mock("@/lib/api/write-rate-limit", () => ({ enforceWriteRateLimit: h.writeLimit }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/env", async (original) => {
  const module = await original<typeof import("@/lib/env")>();
  return { ...module, env: () => ({ ...module.env(), AUTH_URL: "https://app.example" }) };
});
import { POST as complete } from "@/app/api/auth/google/signup/route";
import { GET as list, POST as create } from "@/app/api/admin/google-signup-codes/route";
import { PATCH as disable } from "@/app/api/admin/google-signup-codes/[id]/route";
import { AppError } from "@/lib/errors";
import { GOOGLE_PENDING_COOKIE, GoogleSignupSchema } from "@/lib/auth/google-signup";
function request(path: string, origin = "https://app.example", cookie?: string, body?: unknown) {
  return new NextRequest(`https://app.example${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body ?? { code: "private-code", label: "Event", days: 7 }),
  });
}
const SIGNUP = "/api/auth/google/signup";
const FORM = { code: "private-code", username: "tester.one", acceptTerms: true };
const PENDING = `${GOOGLE_PENDING_COOKIE}=pending-raw`;
beforeEach(() => {
  vi.resetAllMocks();
  h.require.mockResolvedValue({ id: "admin-id", role: "ADMIN" });
  h.session.mockResolvedValue(null);
  h.complete.mockResolvedValue("new-user");
  h.save.mockResolvedValue(undefined);
  h.list.mockResolvedValue([]);
  h.create.mockResolvedValue({ id: "code-id", code: "raw-once" });
  h.disable.mockResolvedValue({ id: "11111111-1111-4111-8111-111111111111" });
});
describe("Complete your signup API (#1293)", () => {
  it("accepts requests only from the canonical origin", async () => {
    const response = await complete(request(SIGNUP, "https://attacker.example", PENDING, FORM));
    expect(response.status).toBe(403);
    expect(h.complete).not.toHaveBeenCalled();
  });
  it("creates the account from the pending cookie and returns a single-use sign-in ticket", async () => {
    const response = await complete(request(SIGNUP, undefined, PENDING, FORM));
    expect(response.status).toBe(201);
    const ticket = (await response.json()).data.ticket as string;
    expect(ticket).toMatch(/^new-user\.\d+\.[0-9a-f]{32}$/);
    expect(h.complete).toHaveBeenCalledWith("pending-raw", FORM);
    expect(h.save).toHaveBeenCalledWith("ticket", ticket, "new-user");
    // The pending sign-up is spent: the cookie is cleared.
    expect(response.cookies.get(GOOGLE_PENDING_COOKIE)?.value).toBe("");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(h.limit).toHaveBeenCalledWith(
      expect.objectContaining({ key: "google-signup-code-ip:192.0.2.1", limit: 600 }),
    );
    expect(h.limit).toHaveBeenCalledWith(
      expect.objectContaining({
        key: expect.stringContaining("google-signup-code-browser:"),
        limit: 10,
      }),
    );
  });
  it("refuses a sign-up that did not accept the Terms, naming the field and keeping the pending sign-up", async () => {
    // Run the real schema, as completeGoogleSignup does before anything else.
    h.complete.mockImplementation(async (_raw: unknown, input: unknown) => {
      GoogleSignupSchema.parse(input);
      return "new-user";
    });
    for (const body of [{ code: "x" }, { code: "x", acceptTerms: false }]) {
      const response = await complete(request(SIGNUP, undefined, PENDING, body));
      expect(response.status).toBe(422);
      const json = (await response.json()) as {
        error: { code: string; fields: Record<string, string[]> };
      };
      expect(json.error.code).toBe("VALIDATION");
      expect(json.error.fields.acceptTerms).toEqual([
        "Accept the Terms of Service and Privacy Policy to continue.",
      ]);
      expect(response.cookies.get(GOOGLE_PENDING_COOKIE)).toBeUndefined();
    }
    expect(h.save).not.toHaveBeenCalled();
  });
  it("keeps the pending sign-up and the browser budget across correctable errors", async () => {
    h.complete.mockRejectedValue(
      new AppError("VALIDATION", "This username is taken. Choose another.", {
        username: ["This username is taken. Choose another."],
      }),
    );
    const first = await complete(request(SIGNUP, undefined, PENDING, FORM));
    expect(first.status).toBe(422);
    expect((await first.json()).error.fields.username).toHaveLength(1);
    expect(first.cookies.get(GOOGLE_PENDING_COOKIE)).toBeUndefined();
    const budget = first.cookies.get("paiflow.google-code-attempt")!.value;
    const second = await complete(
      request(SIGNUP, undefined, `${PENDING}; paiflow.google-code-attempt=${budget}`, FORM),
    );
    expect(second.cookies.get("paiflow.google-code-attempt")!.value).toBe(budget);
    expect(h.limit.mock.calls[1]![0].key).toBe(h.limit.mock.calls[3]![0].key);
  });
  it("clears the cookie of an expired or used pending sign-up", async () => {
    h.complete.mockRejectedValue(new AppError("NOT_FOUND", "Your Google sign-in has expired."));
    const response = await complete(request(SIGNUP, undefined, PENDING, FORM));
    expect(response.status).toBe(404);
    expect(response.cookies.get(GOOGLE_PENDING_COOKIE)?.value).toBe("");
  });
  it("ends the pending sign-up on a conflict that will not change", async () => {
    h.complete.mockRejectedValue(
      new AppError("CONFLICT", "This Google account already has a Paiflow account."),
    );
    const response = await complete(request(SIGNUP, undefined, PENDING, FORM));
    expect(response.status).toBe(409);
    expect(h.discard).toHaveBeenCalledWith("pending-raw");
    expect(response.cookies.get(GOOGLE_PENDING_COOKIE)?.value).toBe("");
  });
  it("does nothing when rate limited", async () => {
    h.limit.mockRejectedValue(
      new AppError("RATE_LIMITED", "Too many requests", undefined, undefined, 60),
    );
    const response = await complete(request(SIGNUP, undefined, PENDING, FORM));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(h.complete).not.toHaveBeenCalled();
  });
  it("refuses a browser that is already signed in", async () => {
    h.session.mockResolvedValue({ id: "someone", role: "USER" });
    const response = await complete(request(SIGNUP, undefined, PENDING, FORM));
    expect(response.status).toBe(403);
    expect(h.complete).not.toHaveBeenCalled();
  });
  it("tells the person to continue with Google when the ticket cannot be issued", async () => {
    h.save.mockRejectedValue(new Error("redis down"));
    const response = await complete(request(SIGNUP, undefined, PENDING, FORM));
    expect(response.status).toBe(500);
    expect((await response.json()).error.message).toContain("Continue with Google to sign in");
    expect(response.cookies.get(GOOGLE_PENDING_COOKIE)?.value).toBe("");
  });
});
describe("Google invitation admin API security", () => {
  it.each(["list", "create", "disable"])(
    "refuses non-admin %s access before reading or writing codes",
    async (operation) => {
      h.require.mockRejectedValue(new AppError("FORBIDDEN", "Insufficient permissions"));
      const response =
        operation === "list"
          ? await list(new NextRequest("https://app.example/api/admin/google-signup-codes"))
          : operation === "create"
            ? await create(request("/api/admin/google-signup-codes"))
            : await disable(request("/api/admin/google-signup-codes/id"), {
                params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }),
              });
      expect(response.status).toBe(403);
      expect(h.require).toHaveBeenCalledWith({ role: "ADMIN" });
      expect(h.list).not.toHaveBeenCalled();
      expect(h.create).not.toHaveBeenCalled();
      expect(h.disable).not.toHaveBeenCalled();
    },
  );
  it("returns an uncached once-only code to admins and audits only its ID", async () => {
    const response = await create(request("/api/admin/google-signup-codes"));
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(h.audit).toHaveBeenCalledWith({
      action: "ADMIN_GOOGLE_SIGNUP_CODE_CREATE",
      userId: "admin-id",
      metadata: { codeId: "code-id" },
    });
  });
  it("admin listing uses a selection that excludes hashes and raw codes", async () => {
    const response = await list(
      new NextRequest("https://app.example/api/admin/google-signup-codes"),
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(h.list.mock.calls[0]![0].select).not.toHaveProperty("codeHash");
    expect(h.list.mock.calls[0]![0].select).not.toHaveProperty("code");
  });
  it("disable uses the admin guard and records a disable time and audit ID", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const response = await disable(request("/api/admin/google-signup-codes/id"), {
      params: Promise.resolve({ id }),
    });
    expect(response.status).toBe(200);
    expect(h.disable).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id }, data: { disabledAt: expect.any(Date) } }),
    );
    expect(h.audit).toHaveBeenCalledWith({
      action: "ADMIN_GOOGLE_SIGNUP_CODE_DISABLE",
      userId: "admin-id",
      metadata: { codeId: id },
    });
  });
  it.each(["", "not-a-uuid", "-1", "1.5"])(
    "rejects invalid pagination cursor %j before querying codes",
    async (cursor) => {
      const response = await list(
        new NextRequest(`https://app.example/api/admin/google-signup-codes?cursor=${cursor}`),
      );
      expect(response.status).toBe(422);
      expect(h.list).not.toHaveBeenCalled();
    },
  );
  it.each([0, 100, 101])("lists %i rows with accurate next-page metadata", async (count) => {
    const rows = Array.from({ length: count }, (_, index) => ({ id: `code-${index}` }));
    h.list.mockResolvedValue(rows);
    const response = await list(
      new NextRequest("https://app.example/api/admin/google-signup-codes"),
    );
    expect(await response.json()).toEqual({
      data: rows.slice(0, 100),
      nextCursor: count > 100 ? "code-99" : null,
    });
  });
  it("keeps an active code reachable and disableable behind more than 100 newer codes", async () => {
    const rows = Array.from({ length: 102 }, (_, index) => ({
      id: `11111111-1111-4111-8111-${String(102 - index).padStart(12, "0")}`,
      label: index === 101 ? "Older active code" : `Newer code ${index}`,
      // Equal timestamps exercise the deterministic ID tie-breaker.
      createdAt: new Date("2026-01-01"),
      expiresAt: new Date("2099-01-01"),
      disabledAt: null,
    }));
    h.list.mockImplementation(async ({ cursor, skip = 0, take }) => {
      const start = cursor ? rows.findIndex((row) => row.id === cursor.id) + skip : 0;
      return rows.slice(start, start + take);
    });
    const first = await list(new NextRequest("https://app.example/api/admin/google-signup-codes"));
    const firstPage = await first.json();
    expect(firstPage.data).toHaveLength(100);
    expect(firstPage.nextCursor).toBe(rows[99]!.id);
    const second = await list(
      new NextRequest(
        `https://app.example/api/admin/google-signup-codes?cursor=${firstPage.nextCursor}`,
      ),
    );
    const secondPage = await second.json();
    expect(secondPage.data.map((row: { id: string }) => row.id)).toEqual(
      rows.slice(100).map((row) => row.id),
    );
    expect(secondPage.nextCursor).toBeNull();
    expect(h.list).toHaveBeenLastCalledWith(
      expect.objectContaining({
        cursor: { id: rows[99]!.id },
        skip: 1,
        take: 101,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }),
    );
    const oldCode = rows[101]!;
    h.disable.mockResolvedValue({ ...oldCode, disabledAt: new Date() });
    const response = await disable(request(`/api/admin/google-signup-codes/${oldCode.id}`), {
      params: Promise.resolve({ id: oldCode.id }),
    });
    expect(response.status).toBe(200);
    expect((await response.json()).data.disabledAt).toBeTruthy();
    expect(h.disable).toHaveBeenCalledWith(expect.objectContaining({ where: { id: oldCode.id } }));
  });
});
