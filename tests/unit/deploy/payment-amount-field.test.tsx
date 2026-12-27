import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ toastError: vi.fn(), fetch: vi.fn(), kit: vi.fn() }));
vi.mock("@/lib/analytics/client", () => ({ track: vi.fn() }));
vi.mock("sonner", () => ({
  toast: { error: mocks.toastError, info: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));
// The real TriggerButton runs; only the wallet behind it is out of reach.
vi.mock("@/components/deploy/wallet-kit", () => ({
  getCachedWalletKit: () => null,
  getWalletKit: mocks.kit,
}));

import AllowanceClient from "@/app/allowance/[deploymentId]/allowance-client";
import TriggerClient from "@/app/trigger/[deploymentId]/trigger-client";
import type { InboundRequirement } from "@/lib/flows/inbound-amount";
import { track } from "@/lib/analytics/client";

const common = {
  deploymentId: "deployment-id",
  contractAddress: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  flowName: "Test flow",
  network: "testnet" as const,
  assetLabel: "XLM",
};
const trigger = (requirement: InboundRequirement = { kind: "variable" }) => (
  <TriggerClient {...common} requirement={requirement} />
);
const allowance = () => (
  <AllowanceClient {...common} templateKind="SUBSCRIPTION" subscriber="GPAYER" />
);

const field = () => screen.getByPlaceholderText<HTMLInputElement>("e.g. 5");
const confirm = () => screen.queryByRole("button", { name: "CONFIRM AMOUNT" });
const pay = () => screen.getByRole("button", { name: /connect wallet|approve/i });
const describedBy = () =>
  (field().getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => (id ? (document.getElementById(id)?.textContent ?? "missing") : ""))
    .join(" ");
const started = () =>
  vi
    .mocked(track)
    .mock.calls.filter(([event]) => event === "trigger_started")
    .map(([, p]) => p);

async function expectBlocked(user: ReturnType<typeof userEvent.setup>) {
  expect(confirm()).toBeNull();
  await user.type(field(), "{Enter}");
  await user.click(pay());
  expect(mocks.toastError).toHaveBeenCalledWith("Enter a valid amount");
  expect(started()).toEqual([]);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(mocks.fetch).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  mocks.kit.mockReturnValue(new Promise(() => {}));
  vi.stubGlobal("fetch", mocks.fetch);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const INVALID = [
  ["1,5", /one decimal point/],
  ["1,000", /one decimal point/],
  ["-5", /one decimal point/],
  ["1.2.3", /one decimal point/],
  ["1.12345678", /At most 7 decimal places/],
] as const;

describe.each([
  ["trigger", trigger],
  ["allowance", allowance],
])("%s amount field", (_page, page) => {
  it.each(INVALID)("keeps a typed %s, explains it and blocks payment", async (text, reason) => {
    const user = userEvent.setup();
    render(page());
    await user.type(field(), text);
    await user.tab();
    expect(field().value).toBe(text);
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(describedBy()).toMatch(reason);
    await expectBlocked(user);
  });

  it.each(INVALID)("treats a pasted %s the same way", async (text, reason) => {
    const user = userEvent.setup();
    render(page());
    await user.click(field());
    await user.paste(text);
    expect(field().value).toBe(text);
    expect(describedBy()).toMatch(reason);
    await expectBlocked(user);
  });

  it("is named by its visible label and asks for no numeric keypad", () => {
    render(page());
    expect(screen.getByRole("textbox", { name: /^Amount .*\(XLM\)$/ })).toBe(field());
    expect(field().type).toBe("text");
    expect(field().getAttribute("inputmode")).toBeNull();
    expect(field().getAttribute("pattern")).toBeNull();
  });

  it("doesn't flag an empty field, but doesn't let it be paid", async () => {
    const user = userEvent.setup();
    render(page());
    expect(field().getAttribute("aria-invalid")).toBeNull();
    expect(screen.getByTestId("amount-error").textContent).toBe("");
    await expectBlocked(user);
  });

  it("clears the error once corrected and pays the exact stroops", async () => {
    const user = userEvent.setup();
    render(page());
    await user.type(field(), "1,5");
    await user.clear(field());
    await user.type(field(), " 1.5 ");
    expect(field().getAttribute("aria-invalid")).toBeNull();
    expect(describedBy()).toBe("");
    await user.click(pay());
    expect(started()).toEqual([]);
    await user.click(confirm()!);
    await user.click(pay());
    expect(started()).toEqual([expect.objectContaining({ amount_stroops: "15000000" })]);
  });
});

describe("trigger link amounts", () => {
  it.each(INVALID)("shows ?amount=%s as it came and doesn't confirm it", async (text, reason) => {
    window.history.replaceState(null, "", `/?amount=${encodeURIComponent(text)}`);
    const user = userEvent.setup();
    render(trigger());
    expect(field().value).toBe(text);
    expect(field().disabled).toBe(false);
    expect(describedBy()).toMatch(reason);
    await expectBlocked(user);
  });

  it("still confirms a valid link amount", async () => {
    window.history.replaceState(null, "", "/?amount=2.5");
    const user = userEvent.setup();
    render(trigger());
    expect(field().disabled).toBe(true);
    await user.click(pay());
    expect(started()).toEqual([expect.objectContaining({ amount_stroops: "25000000" })]);
  });

  const minimum = trigger({ kind: "minimum", stroops: "30000000", asset: { kind: "native" } });

  it("shows a link amount under the minimum with its note, unconfirmed", async () => {
    window.history.replaceState(null, "", "/?amount=2");
    const user = userEvent.setup();
    render(minimum);
    expect(field().value).toBe("2");
    expect(field().disabled).toBe(false);
    expect(describedBy()).toMatch(/send at least that much/);
    await expectBlocked(user);
  });

  it("confirms a link amount at the minimum", async () => {
    window.history.replaceState(null, "", "/?amount=3");
    const user = userEvent.setup();
    render(minimum);
    expect(field().disabled).toBe(true);
    await user.click(pay());
    expect(started()).toEqual([expect.objectContaining({ amount_stroops: "30000000" })]);
  });

  it.each([
    [".5", "5000000"],
    ["5.", "50000000"],
    [" 5 ", "50000000"],
  ])("confirms ?amount=%j at the amount shown", async (text, stroops) => {
    window.history.replaceState(null, "", `/?amount=${encodeURIComponent(text)}`);
    const user = userEvent.setup();
    render(trigger());
    expect(field().value).toBe(text);
    expect(field().disabled).toBe(true);
    await user.click(pay());
    expect(started()).toEqual([expect.objectContaining({ amount_stroops: stroops })]);
  });

  it("lets the flow's exact amount win over the link", async () => {
    window.history.replaceState(null, "", "/?amount=1,5");
    const user = userEvent.setup();
    render(trigger({ kind: "exact", stroops: "30000000", asset: { kind: "native" } }));
    expect(field().value).toBe("3");
    await user.click(pay());
    expect(started()).toEqual([expect.objectContaining({ amount_stroops: "30000000" })]);
  });

  it("keeps the minimum note alongside the error", async () => {
    const user = userEvent.setup();
    render(trigger({ kind: "minimum", stroops: "30000000", asset: { kind: "native" } }));
    await user.type(field(), "3,5");
    expect(describedBy()).toBe("Use digits and one decimal point, like 1.5. Minimum 3 XLM.");
    await user.clear(field());
    await user.type(field(), "2");
    expect(describedBy()).toMatch(/send at least that much/);
    expect(confirm()).toBeNull();
  });
});
