import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TopbarClient from "@/components/app/topbar-client";
import ChangePassword from "@/components/account/change-password";
import PasskeyManager from "@/components/account/passkeys";
import LoginForm from "@/components/auth/login-form";
import { saveWallet } from "@/components/deploy/saved-wallet";

const auth = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock("next-auth/react", () => ({
  signOut: auth.signOut,
  signIn: vi.fn(),
  useSession: () => ({ data: null }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/lib/analytics/client", () => ({ track: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const wallet = {
  topic: "approved-topic",
  walletId: "freighter",
  address: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
};
const saved = () => [
  localStorage.getItem("paiflow_mobile_wallet:testnet"),
  localStorage.getItem("paiflow_mobile_wallet:mainnet"),
];
let ok: boolean;
beforeEach(() => {
  localStorage.clear();
  saveWallet("testnet", wallet);
  saveWallet("mainnet", wallet);
  // Unrelated recovery data must survive a sign-out.
  localStorage.setItem("paiflow_contract_call_pending:d:testnet", "keep");
  ok = true;
  auth.signOut.mockResolvedValue(undefined);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? { ok, json: async () => ({ data: { ok } }) }
        : { ok: true, json: async () => ({ data: [] }) },
    ),
  );
  vi.stubGlobal("confirm", () => true);
  // jsdom logs "not implemented" for the navigation that follows.
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const forgotten = () =>
  waitFor(() => {
    expect(saved()).toEqual([null, null]);
    expect(localStorage.getItem("paiflow_contract_call_pending:d:testnet")).toBe("keep");
  });
async function changePassword() {
  const { container } = render(<ChangePassword />);
  for (const name of ["current", "next"])
    fireEvent.change(container.querySelector(`[name=${name}]`)!, {
      target: { value: "a-long-password" },
    });
  await act(async () => fireEvent.submit(container.querySelector("form")!));
}

describe("signing out forgets the saved wallet", () => {
  it("from the menu", async () => {
    render(<TopbarClient username="demo" privateTemplates={false} />);
    fireEvent.click(screen.getByRole("button", { name: "demo" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /sign out/i })));
    expect(auth.signOut).toHaveBeenCalled();
    await forgotten();
  });

  it("by changing the password", async () => {
    await changePassword();
    await forgotten();
  });

  it("from every device", async () => {
    render(<PasskeyManager />);
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: /sign out|revoke/i })),
    );
    await forgotten();
  });

  it("when the server ended the session", async () => {
    render(<LoginForm reason="session-ended" />);
    await forgotten();
  });

  it("but not when the person is still signed in or only visiting the sign-in page", async () => {
    ok = false;
    await changePassword();
    cleanup();
    render(<LoginForm />);
    expect(saved()).not.toContain(null);
  });
});
