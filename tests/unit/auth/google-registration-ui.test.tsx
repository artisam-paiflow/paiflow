import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
const flags = vi.hoisted(() => ({
  AUTH_URL: "http://localhost:3000",
  ALLOW_PUBLIC_REGISTRATION: false,
  GOOGLE_AUTH_ENABLED: false,
  ALLOW_GOOGLE_REGISTRATION: false,
  GOOGLE_SIGNUP_REQUIRES_CODE: true,
}));
const pending = vi.hoisted(() => ({
  value: { suggestedUsername: "maria.santos" } as { suggestedUsername: string } | null,
  lookups: [] as (string | undefined)[],
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "pending-raw" }) }),
}));
vi.mock("@/lib/auth/google-signup", () => ({
  GOOGLE_PENDING_COOKIE: "paiflow.google-pending",
  pendingGoogleSignup: async (raw: string | undefined) => {
    pending.lookups.push(raw);
    return pending.value;
  },
}));
vi.mock("@/lib/env", () => ({ env: () => flags }));
vi.mock("@/components/auth/register-form", () => ({
  default: () => <div>Password registration form</div>,
}));
vi.mock("@/components/app/logo", () => ({ default: () => <span>Paiflow</span> }));
import RegisterPage from "@/app/register/page";
import GoogleSignupPage from "@/app/auth/signup/page";
afterEach(() => {
  cleanup();
  pending.value = { suggestedUsername: "maria.santos" };
  pending.lookups.length = 0;
});
describe("independent registration UI gates", () => {
  it("finishes a confirmed Google identity with a form and no Google button (#1293)", async () => {
    Object.assign(flags, { GOOGLE_AUTH_ENABLED: true, ALLOW_GOOGLE_REGISTRATION: true });
    render(await GoogleSignupPage({ searchParams: Promise.resolve({ from: "/flows" }) }));
    expect(pending.lookups).toEqual(["pending-raw"]);
    expect(screen.getByRole("heading", { name: "Complete your signup." })).toBeTruthy();
    expect(screen.getByLabelText("Access code")).toBeTruthy();
    expect((screen.getByLabelText("Username") as HTMLInputElement).value).toBe("maria.santos");
    expect(screen.getByRole("button", { name: "CREATE ACCOUNT" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull();
  });
  it("offers Continue with Google when there is no live pending sign-up", async () => {
    Object.assign(flags, { GOOGLE_AUTH_ENABLED: true, ALLOW_GOOGLE_REGISTRATION: true });
    pending.value = null;
    render(await GoogleSignupPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("status").textContent).toContain("expired or was already used");
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
    expect(screen.queryByLabelText("Username")).toBeNull();
  });
  it("offers username-only signup when codes are switched off", async () => {
    Object.assign(flags, {
      GOOGLE_AUTH_ENABLED: true,
      ALLOW_GOOGLE_REGISTRATION: true,
      GOOGLE_SIGNUP_REQUIRES_CODE: false,
    });
    render(await GoogleSignupPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryByLabelText("Access code")).toBeNull();
    expect((screen.getByLabelText("Username") as HTMLInputElement).value).toBe("maria.santos");
    flags.GOOGLE_SIGNUP_REQUIRES_CODE = true;
  });
  it("does not offer code entry when Google registration closes", async () => {
    Object.assign(flags, { GOOGLE_AUTH_ENABLED: true, ALLOW_GOOGLE_REGISTRATION: false });
    render(await GoogleSignupPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryByLabelText("Access code")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("registrations are currently closed");
    expect(pending.lookups).toEqual([]);
  });
  it("offers Google registration without opening password registration", () => {
    Object.assign(flags, {
      ALLOW_PUBLIC_REGISTRATION: false,
      GOOGLE_AUTH_ENABLED: true,
      ALLOW_GOOGLE_REGISTRATION: true,
    });
    render(<RegisterPage />);
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
    expect(screen.queryByText("Password registration form")).toBeNull();
  });
  it("makes Create account the same single Google button as Sign in (#1293)", () => {
    Object.assign(flags, {
      ALLOW_PUBLIC_REGISTRATION: false,
      GOOGLE_AUTH_ENABLED: true,
      ALLOW_GOOGLE_REGISTRATION: true,
    });
    render(<RegisterPage />);
    expect(screen.getAllByRole("button", { name: "Continue with Google" })).toHaveLength(1);
    expect(screen.getByText(/then choose a username and accept the terms/)).toBeTruthy();
    expect(screen.queryByLabelText("Username")).toBeNull();
    expect(screen.queryByLabelText("Access code")).toBeNull();
    expect(document.querySelector("dialog")).toBeNull();
  });
  it("shows disabled registration when Google creation is closed", () => {
    Object.assign(flags, {
      ALLOW_PUBLIC_REGISTRATION: false,
      GOOGLE_AUTH_ENABLED: true,
      ALLOW_GOOGLE_REGISTRATION: false,
    });
    render(<RegisterPage />);
    expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull();
    expect(screen.getByText("REGISTRATION DISABLED")).toBeTruthy();
  });
  it("preserves independent password registration", () => {
    Object.assign(flags, {
      ALLOW_PUBLIC_REGISTRATION: true,
      GOOGLE_AUTH_ENABLED: false,
      ALLOW_GOOGLE_REGISTRATION: false,
    });
    render(<RegisterPage />);
    expect(screen.getByText("Password registration form")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull();
  });
});
