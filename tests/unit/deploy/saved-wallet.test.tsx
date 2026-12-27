import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SavedWalletNotice from "@/components/deploy/saved-wallet-notice";
import {
  forgetSavedWallet,
  forgetSavedWallets,
  parseSavedWallet,
  readSavedWallet,
  rememberConnection,
  saveWallet,
  wasForgotten,
  wasSavedByAnotherTab,
} from "@/components/deploy/saved-wallet";

const address = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const KEY = "paiflow_mobile_wallet:testnet";
const phone = { topic: "approved-topic", walletId: "freighter", address };
const extension = { walletId: "freighter", address };

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("saved wallet", () => {
  it("reads what the payment page saved before this change", () => {
    localStorage.setItem(KEY, JSON.stringify(phone));
    expect(readSavedWallet("testnet")).toEqual(phone);
    expect(readSavedWallet("mainnet")).toBeNull();
  });

  it("stores only the connection ID, wallet and public address", () => {
    saveWallet("testnet", { ...phone, signedXdr: "AAAA", secret: "S…" } as typeof phone);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(phone);
    saveWallet("testnet", extension);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(extension);
  });

  it.each([
    ["not JSON", "{"],
    ["null", "null"],
    ["a string", '"freighter"'],
    ["an array", "[]"],
    ["no address", JSON.stringify({ topic: "t", walletId: "freighter" })],
    ["a secret key", JSON.stringify({ ...extension, address: `S${address.slice(1)}` })],
    ["a short address", JSON.stringify({ ...extension, address: address.slice(1) })],
    ["an unknown extension", JSON.stringify({ ...extension, walletId: "evil" })],
    ["an inherited name", JSON.stringify({ ...extension, walletId: "constructor" })],
    ["an unknown phone wallet", JSON.stringify({ ...phone, walletId: "evil" })],
    // Not downgraded to an extension record.
    ["a broken topic", JSON.stringify({ ...phone, topic: 5 })],
    ["an empty topic", JSON.stringify({ ...phone, topic: "" })],
    ["markup in the topic", JSON.stringify({ ...phone, topic: "<b>" })],
  ])("ignores %s", (_name, raw) => {
    expect(parseSavedWallet(raw)).toBeNull();
  });

  it("works without storage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readSavedWallet("testnet")).toBeNull();
    expect(saveWallet("testnet", phone)).toBe(false);
    expect(() => forgetSavedWallets()).not.toThrow();
    // Never saved, so it can't count as forgotten in the middle of a payment.
    expect(wasForgotten(rememberConnection({}, "testnet", phone))).toBe(false);
  });

  it("doesn't leave an older wallet behind when a new one can't be saved", () => {
    saveWallet("testnet", phone);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(saveWallet("testnet", extension)).toBe(false);
    expect(readSavedWallet("testnet")).toBeNull();
  });

  it("forgets a failed wallet only if it is still the saved one", () => {
    saveWallet("testnet", { ...phone, topic: "newer-topic" });
    forgetSavedWallet("testnet", phone);
    expect(readSavedWallet("testnet")?.topic).toBe("newer-topic");
  });

  it("notices when a held connection's wallet is forgotten or replaced", () => {
    const connection = rememberConnection({}, "testnet", phone);
    expect(wasForgotten(connection)).toBe(false);
    saveWallet("testnet", extension);
    expect(wasForgotten(connection)).toBe(true);
    saveWallet("testnet", phone);
    forgetSavedWallets();
    expect(wasForgotten(connection)).toBe(true);
  });

  it("knows which connections came from another tab", () => {
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: KEY,
        newValue: JSON.stringify({ ...phone, topic: "elsewhere" }),
      }),
    );
    expect(wasSavedByAnotherTab({ ...phone, topic: "elsewhere" })).toBe(true);
    expect(wasSavedByAnotherTab(phone)).toBe(false);
  });
});

describe("SavedWalletNotice", () => {
  it("names the wallet and account without claiming it is connected, and forgets it", () => {
    saveWallet("testnet", phone);
    const { container } = render(<SavedWalletNotice network="testnet" />);
    expect(container.textContent).toContain("Sign with Freighter GBBD47…FLA5");
    expect(container.textContent).not.toMatch(/connected/i);
    expect(screen.getByTitle(address)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use another wallet" }));
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(screen.getByRole("status").textContent).toMatch(/choose one the next time/);
    expect(document.activeElement).toBe(screen.getByRole("status"));
  });

  it("follows a change made in another tab", () => {
    saveWallet("testnet", phone);
    const { container } = render(<SavedWalletNotice network="testnet" />);
    act(() => {
      localStorage.removeItem(KEY);
      window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: null }));
    });
    expect(container.textContent).toBe("");
  });
});
