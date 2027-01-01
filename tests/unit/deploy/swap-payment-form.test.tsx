/**
 * The protected swap payment screen (#1397): docs/design/2026-12-28-quote-approval.md. The real
 * connection, signing recovery, pending record and status poll run; the wallet and the server are
 * made up. `swap-payment-page.test.tsx` runs the same screen against the real prepare route.
 */
import { Profiler } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SwapPaymentForm, { SwapPaymentUnavailable } from "@/components/deploy/swap-payment-form";
import { LanternWallet } from "@/components/deploy/lantern-wallet";
import { saveWallet, readSavedWallet } from "@/components/deploy/saved-wallet";
import { ACCOUNT_READ_TIMEOUT_MS } from "@/components/deploy/selected-wallet-connection";
import { contractCallPendingKey } from "@/lib/contract-call-pending";
import { LanternWalletError } from "@/lib/stellar/lantern-wallet-error";
import type { SwapPaymentTerms } from "@/lib/swap-payments/schema";
import { SWAP_SIGN_CUTOFF_SECONDS } from "@/lib/swap-payments/terms";
// Loaded here so that the code under test never waits for a module while time is faked.
import "@/lib/stellar/wallet-signature";

const mocks = vi.hoisted(() => {
  // jsdom and the SDK's Node Buffer have different Uint8Array realms.
  Object.defineProperty(globalThis, "Uint8Array", {
    configurable: true,
    writable: true,
    value: Object.getPrototypeOf(Buffer.prototype).constructor,
  });
  return {
    kit: vi.fn(),
    track: vi.fn(),
    frame: null as Window | null,
    toast: vi.fn(),
  };
});
vi.mock("@/components/deploy/wallet-kit", () => ({
  getWalletKit: async () => mocks.kit(),
  getCachedWalletKit: () => mocks.kit(),
}));
vi.mock("@/lib/wallet-tracking", () => ({ trackWalletConnection: vi.fn() }));
vi.mock("@/lib/analytics/client", () => ({ track: mocks.track }));
vi.mock("sonner", () => ({
  toast: { success: mocks.toast, info: mocks.toast, warning: mocks.toast, error: mocks.toast },
}));
vi.mock("@/components/deploy/lantern-wallet", async (original) => {
  const actual = await original<typeof import("@/components/deploy/lantern-wallet")>();
  return {
    ...actual,
    trustedLanternOrigin: () => actual.trustedLanternOrigin(mocks.frame ?? undefined),
    selectLanternWallet: (network: "testnet" | "mainnet") =>
      mocks.frame ? new actual.LanternWallet(network, mocks.frame) : null,
  };
});

const DEPLOYMENT = "22222222-2222-4222-8222-222222222222";
const KEY = contractCallPendingKey(DEPLOYMENT, "testnet");
const SUMMARY = `paiflow_swap_payment:${DEPLOYMENT}:testnet`;
const NOW = Date.UTC(2026, 11, 28, 9, 0, 0);
const RECIPIENT = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const REFUSAL = { code: -4, message: "User declined access" };

const TERMS: SwapPaymentTerms = {
  amountStroops: "1000000000",
  estimatedOutStroops: "100000000",
  minOutStroops: "99000000",
  expiresAtLedger: 1234567,
  recipient: {
    address: RECIPIENT,
    setting: { mode: "full" },
    minimumStroops: "99000000",
    remainder: "none",
  },
  contracts: {
    trigger: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    swapper: "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD",
    pay: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    asset: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    assetOut: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  },
};

let payer: Keypair;
let terms: SwapPaymentTerms;
/** Server time minus this device's time. */
let serverAhead: number;
let sequence: number;
let onPrepare: () => Promise<void> | void;
let submitAnswer: () => Promise<Response> | Response;
let txStatus: () => string;
let requests: Array<{ url: string; body: Record<string, string> }>;
let prepared: string[];
let wallet: ReturnType<typeof extension>;
let visibility: DocumentVisibilityState;

const reply = (data: unknown, status = 200) => Response.json({ data }, { status });
const refused = (message: string, status = 422) =>
  Response.json({ error: { code: "VALIDATION", message } }, { status });
const calls = (suffix: string) => requests.filter(({ url }) => url.includes(suffix));
const hashOf = (xdr: string) =>
  TransactionBuilder.fromXDR(xdr, Networks.TESTNET).hash().toString("hex");
const lastHash = () => hashOf(prepared.at(-1)!);
const record = () => JSON.parse(localStorage.getItem(KEY) ?? "null");
function signedBy(xdr: string, signer = payer) {
  const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
  tx.sign(signer);
  return { signedTxXdr: tx.toXDR() };
}
function buildTransaction(source: string) {
  return new TransactionBuilder(new Account(source, String(++sequence)), {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.payment({ destination: RECIPIENT, asset: Asset.native(), amount: "1" }))
    .setTimeout(50)
    .build()
    .toXDR();
}

function extension() {
  const kit = {
    openModal: vi.fn(
      async (options: { onWalletSelected: (wallet: { id: string; name: string }) => void }) =>
        options.onWalletSelected({ id: "freighter", name: "Freighter" }),
    ),
    setWallet: vi.fn(),
    getAddress: vi.fn(async (_options?: { skipRequestAccess?: boolean }) => ({
      address: payer.publicKey(),
    })),
    getNetwork: vi.fn(async () => ({ networkPassphrase: Networks.TESTNET as string })),
    signTransaction: vi.fn(async (xdr: string, _options: object) => signedBy(xdr)),
  };
  return { kit, client: null, modal: null, module: null, mobile: false };
}

async function serve(url: string, init?: RequestInit) {
  const body = init?.body ? JSON.parse(init.body as string) : {};
  requests.push({ url, body });
  if (url.endsWith("/protected-swap/prepare")) {
    // As the route: the server's clock is read before any work.
    const serverTime = Date.now() + serverAhead;
    const xdr = buildTransaction(body.userAddress);
    prepared.push(xdr);
    await onPrepare();
    return reply({
      xdr,
      networkPassphrase: Networks.TESTNET,
      network: "testnet",
      expiresAt: new Date(serverTime + 50_000).toISOString(),
      serverTime: new Date(serverTime).toISOString(),
      terms: { ...terms, amountStroops: body.amount },
    });
  }
  if (url.includes("/protected-swap/submit")) return submitAnswer();
  if (url.includes("/tx-status")) return reply({ status: txStatus() });
  throw new Error(`Unexpected request: ${url}`);
}

const pass = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const state = () => screen.getByTestId("swap-payment-state").dataset.state;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = async (name: string | RegExp) => {
  fireEvent.click(button(name));
  await pass();
};
const field = () => screen.getByLabelText<HTMLInputElement>(/Amount/);
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const text = () => document.body.textContent ?? "";

async function open(trustlineCheck?: Parameters<typeof SwapPaymentForm>[0]["trustlineCheck"]) {
  // Awaited, because the trustline check suspends.
  const page = await act(async () =>
    render(
      <SwapPaymentForm
        deploymentId={DEPLOYMENT}
        flowName="Coffee"
        network="testnet"
        trustlineCheck={trustlineCheck}
      />,
    ),
  );
  await pass();
  return page;
}
async function quoted(amount = "100") {
  await open();
  type(amount);
  await press(/GET QUOTE/);
  expect(state()).toBe("quoted");
}
/** The wallet has the request and hasn't answered. */
function holdSignature() {
  let answer!: { resolve: () => void; reject: (error: unknown) => void };
  wallet.kit.signTransaction.mockImplementationOnce(
    (xdr) =>
      new Promise((resolve, reject) => {
        answer = { resolve: () => resolve(signedBy(xdr)), reject };
      }),
  );
  return {
    resolve: () => act(async () => answer.resolve()),
    reject: (error: unknown) => act(async () => answer.reject(error)),
  };
}
const neverSigned = () => expect(wallet.kit.signTransaction).not.toHaveBeenCalled();

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["Date", "performance", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    now: NOW,
  });
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  payer = Keypair.random();
  terms = structuredClone(TERMS);
  serverAhead = 0;
  sequence = 0;
  onPrepare = () => {};
  submitAnswer = () => reply({ txHash: lastHash(), network: "testnet", status: "PENDING" });
  txStatus = () => "SUCCESS";
  requests = [];
  prepared = [];
  mocks.frame = null;
  wallet = extension();
  mocks.kit.mockImplementation(() => wallet);
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  const held = new Set<string>();
  vi.stubGlobal("navigator", {
    userAgent: "Desktop",
    locks: {
      request: async (key: string, _options: unknown, action: (lock: object | null) => unknown) => {
        if (held.has(key)) return action(null);
        held.add(key);
        try {
          return await action({});
        } finally {
          held.delete(key);
        }
      },
    },
  });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("fetch", vi.fn(serve));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("quote and approval", () => {
  it("quotes only after the wallet is connected, and asks for a signature only after approval", async () => {
    await quoted();
    expect(calls("prepare")).toEqual([
      expect.objectContaining({ body: { amount: "1000000000", userAddress: payer.publicKey() } }),
    ]);
    neverSigned();
    expect(record()).toBeNull();
    await press("APPROVE AND SIGN");
    expect(wallet.kit.signTransaction).toHaveBeenCalledTimes(1);
    expect(wallet.kit.signTransaction.mock.calls[0]![0]).toBe(prepared[0]);
    expect(calls("submit")).toHaveLength(1);
    expect(state()).toBe("confirming");
    await pass(2_000);
    expect(state()).toBe("paid");
    expect(record()).toBeNull();
    expect(requests.some(({ url }) => /\/(trigger|submit-trigger)$/.test(url))).toBe(false);
  });
  it("shows all seven items of the SOW's preview, and the network chip", async () => {
    await quoted();
    const preview = within(screen.getByTestId("swap-quote-preview"));
    expect(preview.getByTestId("quote-amount").textContent).toBe("100 XLM");
    expect(preview.getByTestId("quote-recipient").textContent).toBe(RECIPIENT);
    expect(preview.getByTestId("quote-estimate").textContent).toBe("10 USDC");
    expect(preview.getByTestId("recipient-minimum").textContent).toBe("9.9 USDC");
    expect(preview.getByText(/approved minimum\)/)).toBeTruthy();
    expect(preview.getByText("Quote expires").nextSibling?.textContent).toMatch(/^At .*50/);
    expect(preview.getByText("TESTNET")).toBeTruthy();
    for (const [name, id] of Object.entries(terms.contracts))
      expect(preview.getByTestId(`quote-contract-${name}`).textContent).toBe(id);
    expect(screen.getByTestId("network-chip").textContent).toContain("TESTNET");
  });
  it("shows the recipient's own minimum first, and what stays in the Pay contract", async () => {
    terms.recipient = {
      ...terms.recipient,
      setting: { mode: "percentage", percentageBps: 5_000 },
      minimumStroops: "49500000",
      remainder: "always",
    };
    await quoted();
    expect(screen.getByTestId("recipient-minimum").textContent).toBe("4.95 USDC");
    expect(screen.getByTestId("quote-min-out").textContent).toBe("9.9 USDC");
    expect(screen.getByTestId("quote-remainder").textContent).toMatch(/rest .* stays in the Pay/);
    expect(text()).toContain("50% of the USDC");
  });
  it("explains a fixed Pay that may leave something", async () => {
    terms.recipient = {
      ...terms.recipient,
      setting: { mode: "fixed", amountStroops: "200000000" },
      remainder: "possible",
    };
    await quoted();
    expect(screen.getByTestId("quote-remainder").textContent).toMatch(/more than 20 USDC/);
  });
  it("keeps the recipient's trustline warning before the quote and before approval", async () => {
    const check = Promise.resolve([
      {
        nodeId: "pay",
        address: RECIPIENT,
        status: "no_trustline",
        assetCode: "USDC",
        assetIssuer: RECIPIENT,
        otherIssuers: [],
      },
    ]) as unknown as Parameters<typeof open>[0];
    await open(check);
    expect(screen.getByTestId("trustline-warnings")).toBeTruthy();
    type("1");
    await press(/GET QUOTE/);
    expect(screen.getByTestId("trustline-warnings")).toBeTruthy();
  });
  it.each(["", "0", "1,5", "abc"])("refuses the amount %j with its own message", async (value) => {
    await open();
    type(value);
    await press(/GET QUOTE/);
    expect(screen.getByTestId("amount-error").textContent).not.toBe("");
    expect(text()).not.toMatch(/confirm/i);
    expect(requests).toEqual([]);
    expect(wallet.kit.getAddress).not.toHaveBeenCalled();
  });
  it("fills the amount from a link and starts nothing", async () => {
    window.history.replaceState(null, "", "/?amount=7.5");
    await open();
    expect(field().value).toBe("7.5");
    await pass(5_000);
    expect(requests).toEqual([]);
  });
  it("names the action for the wallet it has", async () => {
    await open();
    button("CONNECT WALLET & GET QUOTE");
    act(() => void saveWallet("testnet", { walletId: "freighter", address: payer.publicKey() }));
    button("GET QUOTE");
  });
  it("shows why a quote was refused, and keeps the amount", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(refused("Not enough liquidity"));
    await open();
    type("3");
    await press(/GET QUOTE/);
    expect(state()).toBe("amount");
    expect(screen.getByRole("alert").textContent).toBe("Not enough liquidity");
    expect(field().value).toBe("3");
  });
  it.each([
    [
      { "retry-after": "37" },
      "Too many quotes were requested from your network. Try again in 37 seconds.",
    ],
    [
      { "retry-after": "1" },
      "Too many quotes were requested from your network. Try again in 1 second.",
    ],
    [{}, "Too many quotes were requested from your network. Try again in a minute."],
    [
      { "retry-after": "soon" },
      "Too many quotes were requested from your network. Try again in a minute.",
    ],
  ])("says that a quote limit was reached, and how long to wait: %j", async (headers, message) => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json(
        { error: { code: "RATE_LIMITED", message: "Too many requests" } },
        { status: 429, headers: headers as Record<string, string> },
      ),
    );
    await open();
    type("3");
    await press(/GET QUOTE/);
    expect(screen.getByRole("alert").textContent).toBe(message);
  });
  it("asks for one quote and one signature however often a button is pressed", async () => {
    await open();
    type("3");
    await act(async () => {
      fireEvent.click(button(/GET QUOTE/));
      fireEvent.click(button(/GET QUOTE/));
    });
    await pass();
    expect(calls("prepare")).toHaveLength(1);
    holdSignature();
    const approve = button("APPROVE AND SIGN");
    await act(async () => {
      fireEvent.click(approve);
      fireEvent.click(approve);
    });
    await pass();
    expect(state()).toBe("signing");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(wallet.kit.signTransaction).toHaveBeenCalledTimes(1);
  });
  it("refuses a quote for another amount than the one asked for", async () => {
    vi.mocked(fetch).mockImplementationOnce(async (url, init) => {
      const { data } = await (await serve(url as string, init)).json();
      return reply({ ...data, terms: { ...data.terms, amountStroops: "5" } });
    });
    await open();
    type("3");
    await press(/GET QUOTE/);
    expect(state()).toBe("amount");
    neverSigned();
  });
  it("can be cancelled while the wallet or the quote doesn't answer", async () => {
    onPrepare = () => new Promise(() => {});
    await open();
    type("3");
    await press(/GET QUOTE/);
    expect(state()).toBe("quoting");
    await press("Cancel");
    expect(state()).toBe("amount");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("an expired quote is never given to the wallet", () => {
  it("a press after the cut-off, before the page noticed", async () => {
    await quoted();
    const reads = wallet.kit.getAddress.mock.calls.length;
    vi.setSystemTime(Date.now() + 45_000);
    await press("APPROVE AND SIGN");
    expect(state()).toBe("expired");
    neverSigned();
    expect(record()).toBeNull();
    // The wallet isn't contacted at all.
    expect(wallet.kit.getAddress).toHaveBeenCalledTimes(reads);
  });
  it("still signs just before the cut-off", async () => {
    await quoted();
    await pass(44_000);
    await press("APPROVE AND SIGN");
    expect(wallet.kit.signTransaction).toHaveBeenCalledTimes(1);
  });
  it("a slow account check after the press", async () => {
    await quoted();
    await pass(43_000);
    wallet.kit.getAddress.mockImplementationOnce(
      () =>
        new Promise((resolve) => setTimeout(() => resolve({ address: payer.publicKey() }), 3_000)),
    );
    await press("APPROVE AND SIGN");
    await pass(3_000);
    expect(state()).toBe("expired");
    neverSigned();
    expect(record()).toBeNull();
  });
  it("the cut-off is no shorter than an extension's last account read", () => {
    expect(SWAP_SIGN_CUTOFF_SECONDS * 1000).toBeGreaterThanOrEqual(ACCOUNT_READ_TIMEOUT_MS);
  });
  it("a page paused during the extension's last account read, answered on resume", async () => {
    await quoted();
    let answer!: () => void;
    // The first read confirms the account before anything is saved; the second is the last one.
    wallet.kit.getAddress
      .mockResolvedValueOnce({ address: payer.publicKey() })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answer = () => resolve({ address: payer.publicKey() });
          }),
      );
    await press("APPROVE AND SIGN");
    expect(record()).toMatchObject({ phase: "signing" });
    vi.setSystemTime(Date.now() + 120_000);
    await act(async () => answer());
    neverSigned();
    // The wallet was never asked, so the payer can go on at once.
    expect(record()).toBeNull();
    expect(state()).toBe("expired");
  });
  it("a prepare response handled minutes late", async () => {
    onPrepare = () => {
      // The phone suspended the page: its timers and `performance` stood still.
      vi.setSystemTime(Date.now() + 180_000);
    };
    await open();
    type("1");
    await press(/GET QUOTE/);
    expect(state()).toBe("expired");
    expect(screen.queryByRole("button", { name: "APPROVE AND SIGN" })).toBeNull();
    neverSigned();
  });
  it("a slow prepare response counts from before the request", async () => {
    onPrepare = () => new Promise((resolve) => setTimeout(resolve, 20_000));
    await open();
    type("1");
    await press(/GET QUOTE/);
    await pass(20_000);
    expect(state()).toBe("quoted");
    await pass(24_999);
    expect(state()).toBe("quoted");
    await pass(1);
    expect(state()).toBe("expired");
    neverSigned();
  });
  it("a page resumed after expiry, whose timers were paused", async () => {
    await quoted();
    vi.setSystemTime(Date.now() + 60_000);
    await press("APPROVE AND SIGN");
    expect(state()).toBe("expired");
    neverSigned();
  });
  it.each([
    ["ahead", 7_200_000],
    ["behind", -7_200_000],
  ])("a device clock that is hours %s", async (_name, offset) => {
    serverAhead = -offset;
    vi.setSystemTime(NOW + offset);
    await quoted();
    await pass(44_999);
    expect(state()).toBe("quoted");
    await pass(1);
    expect(state()).toBe("expired");
    neverSigned();
  });
  it("a device clock set back while the quote is shown", async () => {
    await quoted();
    await pass(30_000);
    vi.setSystemTime(Date.now() - 3_600_000);
    await pass(15_000);
    expect(state()).toBe("expired");
    neverSigned();
  });
});

describe("the countdown", () => {
  const timer = () => screen.getByTestId("quote-countdown");
  const announced = () => screen.getByTestId("quote-announcement").textContent;
  it("goes from fresh to expiring to expired by itself, each looking different without color", async () => {
    await quoted();
    const looks = [];
    for (const wait of [0, 35_000, 10_000]) {
      await pass(wait);
      looks.push([timer().dataset.phase, timer().querySelector("span")!.textContent]);
    }
    expect(looks).toEqual([
      ["fresh", "schedule"],
      ["expiring", "hourglass_bottom"],
      ["expired", "timer_off"],
    ]);
    expect(timer().textContent).toContain("Quote expired");
    expect(state()).toBe("expired");
  });
  it("shows the seconds left, and tells screen readers only twice", async () => {
    await quoted();
    expect(timer().textContent).toContain("Quote expires in 0:49");
    const heard: Array<string | null> = [];
    for (let second = 0; second <= 50; second++) {
      if (heard.at(-1) !== announced()) heard.push(announced());
      await pass(1_000);
    }
    expect(heard).toEqual([
      "",
      "This quote expires in less than 15 seconds.",
      "This quote expired. Get a new quote to continue.",
    ]);
    expect(screen.getByTestId("quote-announcement").getAttribute("aria-live")).toBe("polite");
    expect(timer().closest("[aria-live], [role=status], [role=alert]")).toBeNull();
  });
  it("replaces the sign button at the cut-off with no press, for the pointer and the keyboard", async () => {
    await quoted();
    // Testing Library looks for Jest's name when it has to move faked time.
    vi.stubGlobal("jest", { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const approve = button("APPROVE AND SIGN");
    approve.focus();
    const reads = wallet.kit.getAddress.mock.calls.length;
    await pass(45_000);
    expect(screen.queryByRole("button", { name: /SIGN/ })).toBeNull();
    button("GET A NEW QUOTE");
    // The focused button is gone, so the reader is taken to the heading that says why.
    expect(document.activeElement).toBe(screen.getByTestId("swap-payment-state"));
    await user.keyboard("{Enter} ");
    fireEvent.click(approve);
    await pass();
    expect(state()).toBe("expired");
    neverSigned();
    expect(record()).toBeNull();
    expect(wallet.kit.getAddress).toHaveBeenCalledTimes(reads);
    expect(calls("prepare")).toHaveLength(1);
  });
  it("has no sign button in the very frame that says the quote expired", async () => {
    const frames: Array<{ state?: string; phase?: string; canSign: boolean }> = [];
    // Called for each commit, before the effect that changes the state.
    const capture = () =>
      frames.push({
        state: document.querySelector<HTMLElement>("[data-state]")?.dataset.state,
        phase: document.querySelector<HTMLElement>("[data-phase]")?.dataset.phase,
        canSign: screen.queryByRole("button", { name: "APPROVE AND SIGN" }) !== null,
      });
    await act(async () =>
      render(
        <Profiler id="page" onRender={capture}>
          <SwapPaymentForm deploymentId={DEPLOYMENT} flowName="Coffee" network="testnet" />
        </Profiler>,
      ),
    );
    await pass();
    type("100");
    await press(/GET QUOTE/);
    await pass(45_000);
    expect(frames).toContainEqual({ state: "quoted", phase: "fresh", canSign: true });
    const cutOff = frames.filter(({ state, phase }) => state === "quoted" && phase === "expired");
    expect(cutOff.length).toBeGreaterThan(0);
    expect(cutOff.every(({ canSign }) => !canSign)).toBe(true);
  });
  it("leaves a payer who is reading where they are", async () => {
    await quoted();
    const link = screen.getAllByRole("link")[0]!;
    link.focus();
    await pass(45_000);
    expect(state()).toBe("expired");
    expect(document.activeElement).toBe(link);
  });
  it("notices on return to a paused page, before any press", async () => {
    await quoted();
    vi.setSystemTime(Date.now() + 60_000);
    expect(state()).toBe("quoted");
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(state()).toBe("expired");
    expect(screen.queryByRole("button", { name: /SIGN/ })).toBeNull();
  });
  it("keeps counting to the time limit while the wallet has the request", async () => {
    txStatus = () => "PENDING";
    await quoted();
    holdSignature();
    await press("APPROVE AND SIGN");
    await pass(46_000);
    // Past the cut-off for asking, a signature is still in time.
    expect(state()).toBe("signing");
    expect(timer().dataset.phase).toBe("expiring");
    expect(timer().textContent).toContain("0:03");
    await pass(4_500);
    expect(state()).toBe("resolving");
    expect(screen.queryByTestId("quote-countdown")).toBeNull();
  });
  it("drops an old problem when the quote expires", async () => {
    await quoted();
    wallet.kit.signTransaction.mockRejectedValueOnce(REFUSAL);
    await press("APPROVE AND SIGN");
    expect(screen.getByRole("alert")).toBeTruthy();
    await pass(45_000);
    expect(state()).toBe("expired");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("a new quote", () => {
  const setPrice = (minimum: string, estimate: string) => {
    terms.minOutStroops = terms.recipient.minimumStroops = minimum;
    terms.estimatedOutStroops = estimate;
  };
  const change = () => screen.queryByTestId("quote-change");
  const directions = () =>
    [...change()!.querySelectorAll<HTMLElement>("[data-direction]")].map((row) => [
      row.dataset.direction,
      row.querySelector("dd")!.textContent,
    ]);
  const requote = async (minimum: string, estimate: string) => {
    await quoted();
    await pass(45_000);
    setPrice(minimum, estimate);
    await press("GET A NEW QUOTE");
    expect(state()).toBe("quoted");
  };
  it("is never asked for by the page itself", async () => {
    await quoted();
    await pass(300_000);
    expect(state()).toBe("expired");
    expect(calls("prepare")).toHaveLength(1);
  });
  it.each([
    [
      "up",
      ["99500000", "100500000"],
      [
        ["up", "Was 9.9 → , now 9.95 USDCarrow_upward0.05 USDC more"],
        ["up", "Was 10 → , now 10.05 USDCarrow_upward0.05 USDC more"],
      ],
    ],
    [
      "down",
      ["98000000", "99000000"],
      [
        ["down", "Was 9.9 → , now 9.8 USDCarrow_downward0.1 USDC less"],
        ["down", "Was 10 → , now 9.9 USDCarrow_downward0.1 USDC less"],
      ],
    ],
    [
      "unchanged",
      ["99000000", "100000000"],
      [
        ["same", "Was 9.9 → , now 9.9 USDCequalNo change"],
        ["same", "Was 10 → , now 10 USDCequalNo change"],
      ],
    ],
    [
      "in the estimate alone",
      ["99000000", "100000001"],
      [
        ["same", "Was 9.9 → , now 9.9 USDCequalNo change"],
        ["up", "Was 10 → , now 10.0000001 USDCarrow_upward0.0000001 USDC more"],
      ],
    ],
  ] as const)("shows a price that went %s", async (name, [minimum, estimate], rows) => {
    await requote(minimum, estimate);
    expect(directions()).toEqual(rows);
    expect(within(change()!).getByRole("heading").textContent).toBe(
      name === "unchanged" ? "New quote: same price" : "New quote: price changed",
    );
  });
  it("needs a new approval, and only its own transaction can be signed", async () => {
    await requote("98000000", "99000000");
    neverSigned();
    await pass(5_000);
    neverSigned();
    await press("APPROVE AND SIGN");
    expect(wallet.kit.signTransaction).toHaveBeenCalledTimes(1);
    expect(prepared).toHaveLength(2);
    expect(wallet.kit.signTransaction.mock.calls[0]![0]).toBe(prepared[1]);
    expect(hashOf(calls("submit")[0]!.body.signedXdr!)).toBe(hashOf(prepared[1]!));
  });
  it("compares with the last quote, not the first", async () => {
    await requote("98000000", "99000000");
    await pass(45_000);
    setPrice("98500000", "99500000");
    await press("GET A NEW QUOTE");
    expect(directions()[0]).toEqual(["up", "Was 9.8 → , now 9.85 USDCarrow_upward0.05 USDC more"]);
  });
  it("compares nothing on a first quote, or after the amount changed", async () => {
    await quoted();
    expect(change()).toBeNull();
    await press("Change amount");
    type("200");
    await press(/GET QUOTE/);
    expect(change()).toBeNull();
    // Back to the first amount: that is a change too.
    await press("Change amount");
    type("100");
    await press(/GET QUOTE/);
    expect(change()).toBeNull();
  });
  it("compares nothing once the amount was changed and changed back", async () => {
    await quoted();
    await press("Change amount");
    type("200");
    type("100");
    await press(/GET QUOTE/);
    expect(change()).toBeNull();
  });
  it.each([
    ["the same amount", "", true],
    ["another amount from a new link", "/?amount=7", false],
  ])("after a reload, compares only for %s", async (_name, link, compares) => {
    await quoted();
    cleanup();
    if (link) window.history.replaceState(null, "", link);
    await open();
    await press(/GET QUOTE/);
    expect(state()).toBe("quoted");
    expect(change() !== null).toBe(compares);
  });
  it("still compares after a failed attempt to get one", async () => {
    await quoted();
    await pass(45_000);
    vi.mocked(fetch).mockResolvedValueOnce(refused("Not enough liquidity"));
    await press("GET A NEW QUOTE");
    expect(state()).toBe("amount");
    await press(/GET QUOTE/);
    expect(directions()[0]![0]).toBe("same");
  });
  it("still compares after a failed attempt and a reload", async () => {
    await quoted();
    await pass(45_000);
    vi.mocked(fetch).mockResolvedValueOnce(refused("Not enough liquidity"));
    await press("GET A NEW QUOTE");
    cleanup();
    await open();
    setPrice("98000000", "99000000");
    await press(/GET QUOTE/);
    expect(directions()[0]![0]).toBe("down");
  });
  it("does not compare with a quote that was cancelled before it was shown", async () => {
    await open();
    type("100");
    vi.mocked(fetch).mockImplementationOnce(async (url, init) => {
      const body = await (await serve(url as string, init)).json();
      const response = reply(null);
      // Cancelled between the answer and the quote.
      response.json = async () => {
        fireEvent.click(button("Cancel"));
        return body;
      };
      return response;
    });
    await press(/GET QUOTE/);
    expect(state()).toBe("amount");
    await press(/GET QUOTE/);
    expect(state()).toBe("quoted");
    expect(change()).toBeNull();
  });
  it("starts no comparison with a payment that was already made", async () => {
    await quoted();
    await press("APPROVE AND SIGN");
    await pass(2_000);
    await press("Make another payment");
    type("100");
    await press(/GET QUOTE/);
    expect(change()).toBeNull();
  });
});

describe("what the wallet reports, in words that fit this screen", () => {
  it("catches a wallet on another network on its first connection, before a quote", async () => {
    wallet.kit.getNetwork.mockResolvedValue({ networkPassphrase: Networks.PUBLIC });
    await open();
    type("5");
    await press(/GET QUOTE/);
    expect(state()).toBe("amount");
    expect(screen.getByRole("alert").textContent).toBe(
      "Freighter is on another network. Switch it to testnet, then try again.",
    );
    expect(requests).toEqual([]);
    expect(readSavedWallet("testnet")).toBeNull();
    wallet.kit.getNetwork.mockResolvedValue({ networkPassphrase: Networks.TESTNET });
    await press(/GET QUOTE/);
    expect(state()).toBe("quoted");
  });
  it("explains a refused connection without the wallet kit's own text", async () => {
    wallet.kit.getAddress.mockRejectedValueOnce({
      code: -3,
      message: "Getting the address is not allowed, please request access first.",
    });
    await open();
    type("5");
    await press(/GET QUOTE/);
    expect(screen.getByRole("alert").textContent).toBe(
      "Freighter didn’t accept the connection. Nothing was signed. Try again and approve it in Freighter.",
    );
    expect(requests).toEqual([]);
  });
  it("names the quote's account when the wallet switched to another, and signs once it is back", async () => {
    await quoted();
    const own = payer.publicKey();
    wallet.kit.getAddress.mockResolvedValue({ address: Keypair.random().publicKey() });
    await press("APPROVE AND SIGN");
    expect(state()).toBe("quoted");
    const alert = screen.getByRole("alert").textContent!;
    expect(alert).toContain(`This quote is for ${own.slice(0, 6)}…${own.slice(-4)}`);
    expect(alert).not.toMatch(/connect again/i);
    // What it tells the payer to press is on the screen.
    button("Use another wallet");
    neverSigned();
    expect(record()).toBeNull();
    wallet.kit.getAddress.mockResolvedValue({ address: own });
    await press("APPROVE AND SIGN");
    expect(wallet.kit.signTransaction).toHaveBeenCalledTimes(1);
  });
  it("says how to go on when Lantern's extension ended its connection after the quote", async () => {
    // Lantern's own module ends its grant when its account changes; the connection sees only that.
    let generation = 1;
    Object.assign(wallet, {
      lantern: {
        get connectionGeneration() {
          return generation;
        },
        assertConnectionGeneration: (expected: number) => {
          if (expected !== generation) throw new LanternWalletError("LANTERN_WRONG_ACCOUNT");
        },
      },
    });
    wallet.kit.openModal.mockImplementation(async (options) =>
      options.onWalletSelected({ id: "lantern", name: "Lantern" }),
    );
    await quoted();
    generation++;
    await press("APPROVE AND SIGN");
    expect(state()).toBe("quoted");
    expect(screen.getByRole("alert").textContent).toBe(
      "Your wallet connection ended or changed. Approve again to reconnect, or choose Use another wallet.",
    );
    neverSigned();
    expect(record()).toBeNull();
    await press("APPROVE AND SIGN");
    expect(wallet.kit.signTransaction).toHaveBeenCalledTimes(1);
  });
  it.each(["freighter", "lantern"])(
    "says how to go on when %s doesn't confirm its account",
    async (id) => {
      wallet.kit.openModal.mockImplementation(async (options) =>
        options.onWalletSelected({ id, name: id }),
      );
      await quoted();
      wallet.kit.getAddress.mockRejectedValueOnce(new Error("locked"));
      await press("APPROVE AND SIGN");
      expect(state()).toBe("quoted");
      expect(screen.getByRole("alert").textContent).toBe(
        "Your wallet didn’t confirm its account. No signature was requested. Unlock it and approve again, or choose Use another wallet.",
      );
      neverSigned();
    },
  );
  it.each(["account", "network"])(
    "does not say to connect again when the %s changed while it was signing",
    async (what) => {
      txStatus = () => "PENDING";
      await quoted();
      wallet.kit.signTransaction.mockImplementationOnce(async (xdr) => {
        if (what === "account")
          wallet.kit.getAddress.mockResolvedValue({ address: Keypair.random().publicKey() });
        else wallet.kit.getNetwork.mockResolvedValue({ networkPassphrase: Networks.PUBLIC });
        return signedBy(xdr);
      });
      await press("APPROVE AND SIGN");
      expect(state()).toBe("resolving");
      expect(screen.getByRole("alert").textContent).toBe(
        `Your wallet changed its ${what} during this payment, so Paiflow didn’t use the signature.`,
      );
      expect(record()).toMatchObject({ phase: "signing" });
      expect(calls("submit")).toEqual([]);
    },
  );
});

describe("a confirmed payment", () => {
  const paid = async () => {
    await quoted();
    await press("APPROVE AND SIGN");
    await pass(2_000);
    expect(state()).toBe("paid");
  };
  it("stands out with an icon, one line and one toast", async () => {
    await paid();
    expect(screen.getByTestId("payment-success-icon").textContent).toBe("check_circle");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Payment confirmed");
    expect(screen.getByTestId("payment-result").textContent).toBe(
      "You paid 100 XLM. The recipient got at least 9.9 USDC.",
    );
    await pass(10_000);
    expect(mocks.toast.mock.calls.map(([message]) => message)).toEqual(["Payment confirmed"]);
  });
  it("is not announced again after a reload, but still shown", async () => {
    await paid();
    mocks.toast.mockClear();
    cleanup();
    await pass();
    await open();
    expect(state()).toBe("paid");
    expect(screen.getByTestId("payment-result").textContent).toContain("You paid 100 XLM");
    expect(mocks.toast).not.toHaveBeenCalled();
  });
  it("is announced when it confirms after a reload", async () => {
    localStorage.setItem(KEY, JSON.stringify({ txHash: "d".repeat(64) }));
    await open();
    await pass(2_000);
    expect(state()).toBe("paid");
    expect(mocks.toast).toHaveBeenCalledTimes(1);
    // Without this tab's copy of the terms it claims no amount.
    expect(screen.getByTestId("payment-result").textContent).toBe(
      "The network confirmed this payment.",
    );
  });
  it.each(["FAILED", "EXPIRED"])("has none of that for %s", async (status) => {
    txStatus = () => status;
    await quoted();
    await press("APPROVE AND SIGN");
    await pass(2_000);
    expect(state()).toBe(status.toLowerCase());
    expect(screen.queryByTestId("payment-success-icon")).toBeNull();
    expect(screen.queryByTestId("payment-result")).toBeNull();
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});

describe("the time limit with the wallet open", () => {
  it("ends the wait, never submits a late signature, and lets the payer start again once expiry is proven", async () => {
    txStatus = () => "PENDING";
    await quoted();
    const late = holdSignature();
    await press("APPROVE AND SIGN");
    expect(state()).toBe("signing");
    expect(record()).toMatchObject({ txHash: lastHash(), phase: "signing" });
    await pass(50_500);
    expect(state()).toBe("resolving");
    expect(text()).toContain("This quote expired. Paiflow sent nothing.");
    expect(screen.queryByRole("button", { name: /QUOTE|SIGN/ })).toBeNull();
    await late.resolve();
    await pass(4_000);
    expect(calls("submit")).toEqual([]);
    // Not by timeout: only the server's proof releases it.
    expect(record()).toMatchObject({ phase: "signing" });
    txStatus = () => "EXPIRED";
    await pass(2_000);
    expect(state()).toBe("expired");
    expect(record()).toBeNull();
    // The next attempt has a connection of its own, and works.
    txStatus = () => "SUCCESS";
    await press("GET A NEW QUOTE");
    expect(state()).toBe("quoted");
    await press("APPROVE AND SIGN");
    await pass(2_000);
    expect(state()).toBe("paid");
    expect(calls("submit")).toHaveLength(1);
    expect(hashOf(calls("submit")[0]!.body.signedXdr!)).toBe(hashOf(prepared[1]!));
  });
  it("notices on return to a page whose timers were paused, before a waiting signature is used", async () => {
    txStatus = () => "PENDING";
    await quoted();
    const late = holdSignature();
    await press("APPROVE AND SIGN");
    vi.setSystemTime(Date.now() + 120_000);
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(state()).toBe("resolving");
    await late.resolve();
    await pass();
    expect(calls("submit")).toEqual([]);
  });
  it("does not submit a signature that arrives after the limit but before the page noticed", async () => {
    txStatus = () => "PENDING";
    await quoted();
    const late = holdSignature();
    await press("APPROVE AND SIGN");
    vi.setSystemTime(Date.now() + 120_000);
    await late.resolve();
    await act(async () => {
      await Promise.resolve();
    });
    await pass();
    expect(calls("submit")).toEqual([]);
    expect(state()).toBe("resolving");
    expect(record()).toMatchObject({ phase: "signing" });
  });
  it("submits a signature that arrives after the cut-off but in time", async () => {
    await quoted();
    const signature = holdSignature();
    await press("APPROVE AND SIGN");
    await pass(47_000);
    await signature.resolve();
    await pass();
    expect(calls("submit")).toHaveLength(1);
  });
  it("a refusal after the limit no longer releases the record", async () => {
    txStatus = () => "PENDING";
    await quoted();
    const late = holdSignature();
    await press("APPROVE AND SIGN");
    await pass(50_500);
    await late.reject(REFUSAL);
    await pass();
    expect(record()).toMatchObject({ phase: "signing" });
  });
});

describe("when the payer may pay again", () => {
  it("at once after the wallet's own refusal, with a new connection for the same payer", async () => {
    await quoted();
    wallet.kit.signTransaction.mockRejectedValueOnce(REFUSAL);
    const reads = wallet.kit.getNetwork.mock.calls.length;
    await press("APPROVE AND SIGN");
    expect(state()).toBe("quoted");
    expect(screen.getByRole("alert").textContent).toMatch(/cancelled/);
    expect(record()).toBeNull();
    await press("APPROVE AND SIGN");
    expect(wallet.kit.getNetwork.mock.calls.length).toBeGreaterThan(reads);
    expect(calls("prepare")).toHaveLength(1);
    expect(calls("submit")).toHaveLength(1);
  });
  it("not with another account for the same quote", async () => {
    await quoted();
    wallet.kit.signTransaction.mockRejectedValueOnce(REFUSAL);
    await press("APPROVE AND SIGN");
    const other = Keypair.random().publicKey();
    wallet.kit.getAddress.mockResolvedValue({ address: other });
    await press("APPROVE AND SIGN");
    expect(screen.getByRole("alert").textContent).toMatch(/Only the account that started this/);
    expect(wallet.kit.signTransaction).toHaveBeenCalledTimes(1);
    expect(record()).toBeNull();
  });
  it("at once when the wallet was never asked", async () => {
    await quoted();
    wallet.kit.getAddress.mockRejectedValueOnce(new Error("locked"));
    await press("APPROVE AND SIGN");
    neverSigned();
    expect(state()).toBe("quoted");
    expect(record()).toBeNull();
  });
  it("not after an unclear wallet error, until the network gives a final answer", async () => {
    txStatus = () => "PENDING";
    await quoted();
    wallet.kit.signTransaction.mockRejectedValueOnce(new Error("Port closed"));
    await press("APPROVE AND SIGN");
    expect(state()).toBe("resolving");
    expect(text()).toContain("couldn’t tell whether your wallet signed");
    expect(text()).not.toContain("This quote expired");
    await pass(10_000);
    expect(record()).toMatchObject({ phase: "signing" });
    txStatus = () => "EXPIRED";
    await pass(2_000);
    expect(state()).toBe("expired");
    expect(record()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("not while another tab is paying this deployment", async () => {
    await quoted();
    localStorage.setItem(KEY, JSON.stringify({ txHash: "b".repeat(64) }));
    txStatus = () => "PENDING";
    await press("APPROVE AND SIGN");
    neverSigned();
    expect(record()).toEqual({ txHash: "b".repeat(64) });
    expect(state()).toBe("confirming");
  });
  it("says so when another tab holds the lock, and asks for nothing", async () => {
    await quoted();
    await act(async () => {
      void navigator.locks.request(KEY, { ifAvailable: true }, () => new Promise(() => {}));
    });
    await press("APPROVE AND SIGN");
    expect(state()).toBe("quoted");
    expect(screen.getByRole("alert").textContent).toMatch(/Another tab/);
    neverSigned();
  });
  it("points at the other tab's payment, not at this quote, when that tab holds the lock", async () => {
    await quoted();
    const other = "b".repeat(64);
    await act(async () => {
      void navigator.locks.request(KEY, { ifAvailable: true }, () => new Promise(() => {}));
    });
    localStorage.setItem(KEY, JSON.stringify({ txHash: other }));
    await press("APPROVE AND SIGN");
    neverSigned();
    expect(state()).toBe("unknown");
    expect(screen.getByTestId("payment-hash").textContent).toBe(other);
    expect(screen.queryByText("100 XLM")).toBeNull();
    expect(screen.getByRole("alert").textContent).toMatch(/Another tab/);
  });
  it("not when stored status can't be read", async () => {
    localStorage.setItem(KEY, "{");
    await open();
    type("1");
    await press(/GET QUOTE/);
    expect(requests).toEqual([]);
    expect(screen.getByRole("alert")).toBeTruthy();
  });
  const allowance = () =>
    localStorage.setItem(
      `paiflow_allowance_pending:${DEPLOYMENT}:testnet`,
      JSON.stringify({ txHash: "a".repeat(64), intent: "x" }),
    );
  it("not while an approval on this deployment is unresolved: before the quote", async () => {
    allowance();
    await open();
    type("1");
    await press(/GET QUOTE/);
    expect(requests).toEqual([]);
    expect(wallet.kit.getAddress).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(/unresolved/);
  });
  it("not while an approval on this deployment is unresolved: before the signature", async () => {
    await quoted();
    allowance();
    await press("APPROVE AND SIGN");
    neverSigned();
    expect(record()).toBeNull();
    expect(screen.getByRole("alert").textContent).toMatch(/unresolved/);
  });
  it("not when stored status became unreadable after the wallet was asked", async () => {
    await quoted();
    wallet.kit.signTransaction.mockImplementationOnce(async () => {
      localStorage.setItem(KEY, "{");
      throw REFUSAL;
    });
    await press("APPROVE AND SIGN");
    expect(state()).toBe("unknown");
    expect(screen.getByRole("alert").textContent).toMatch(/record .* can’t be read/);
    expect(screen.queryByRole("button", { name: /QUOTE|SIGN/ })).toBeNull();
    expect(calls("submit")).toEqual([]);
  });
  it("connects again when the wallet was forgotten without this page noticing", async () => {
    await quoted();
    expect(wallet.kit.openModal).toHaveBeenCalledTimes(1);
    localStorage.removeItem("paiflow_mobile_wallet:testnet");
    await press("APPROVE AND SIGN");
    expect(wallet.kit.openModal).toHaveBeenCalledTimes(2);
  });
  it("gives up the quote when its wallet is forgotten", async () => {
    await quoted();
    await press("Use another wallet");
    expect(state()).toBe("amount");
    expect(readSavedWallet("testnet")).toBeNull();
  });
});

describe("submission answers", () => {
  const sign = async () => {
    await quoted();
    await press("APPROVE AND SIGN");
  };
  const answer = (status: string, code?: string) => () =>
    reply({
      txHash: lastHash(),
      network: "testnet",
      status,
      ...(code ? { error: { code, message: "x" } } : {}),
    });
  it.each([
    ["SUCCESS", undefined, "paid"],
    ["FAILED", "ONCHAIN_FAILED", "failed"],
    ["REJECTED", "EXPIRED", "expired"],
  ])("%s %s is final", async (status, code, expected) => {
    submitAnswer = answer(status, code);
    await sign();
    expect(state()).toBe(expected);
    expect(record()).toBeNull();
    expect(calls("tx-status")).toEqual([]);
  });
  it.each([
    ["UNKNOWN", answer("UNKNOWN"), "confirming", /Don’t pay again until this is known/],
    ["RPC_REJECTED", answer("REJECTED", "RPC_REJECTED"), "refused", /network didn’t accept/],
    ["a refusal", () => refused("Swap payment refused: floor"), "refused", /refused: floor/],
    ["a conflict", () => refused("Already claimed", 409), "refused", /Already claimed/],
    ["429", () => refused("Slow down", 429), "confirming", /couldn’t confirm that the payment/],
    ["500", () => refused("Oops", 500), "confirming", /couldn’t confirm that the payment/],
    ["not JSON", () => new Response("<html>"), "confirming", /couldn’t confirm that the pay/],
    [
      "another hash",
      () => reply({ txHash: "c".repeat(64), status: "SUCCESS" }),
      "confirming",
      /couldn’t/,
    ],
    ["no answer", () => Promise.reject(new TypeError("Failed to fetch")), "confirming", /couldn’t/],
  ])("%s keeps the record and follows the network", async (_name, given, expected, message) => {
    txStatus = () => "PENDING";
    submitAnswer = given;
    await sign();
    expect(state()).toBe(expected);
    expect(text()).toMatch(message);
    expect(record()).toMatchObject({ txHash: lastHash(), phase: "submitted" });
    expect(screen.queryByRole("button", { name: /QUOTE|SIGN|another payment/ })).toBeNull();
    txStatus = () => "EXPIRED";
    await pass(2_000);
    expect(state()).toBe("expired");
    expect(record()).toBeNull();
    // The reason for a refusal stays.
    if (expected === "refused") expect(screen.getByRole("alert").textContent).toMatch(message);
    expect(calls("submit")).toHaveLength(1);
  });
  it("a payment nobody can vouch for stays unknown until it is checked", async () => {
    txStatus = () => "PENDING";
    await sign();
    // The quote had 50 seconds left, and the proof needs a little longer than that.
    await pass(70_000);
    expect(state()).toBe("confirming");
    await pass(15_000);
    expect(state()).toBe("unknown");
    expect(record()).toMatchObject({ phase: "submitted" });
    expect(text()).toContain("Don’t pay again");
    txStatus = () => "SUCCESS";
    await press("CHECK STATUS");
    await pass(2_000);
    expect(state()).toBe("paid");
  });
  it("checks again by itself when the payer returns to the page", async () => {
    txStatus = () => "PENDING";
    await sign();
    await pass(85_000);
    expect(state()).toBe("unknown");
    txStatus = () => "SUCCESS";
    visibility = "hidden";
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    await pass(5_000);
    expect(state()).toBe("unknown");
    visibility = "visible";
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    await pass(2_000);
    expect(state()).toBe("paid");
  });
  it("keeps the result until the payer deliberately starts another payment", async () => {
    await sign();
    await pass(2_000);
    await pass(60_000);
    expect(state()).toBe("paid");
    const summary = within(screen.getByTestId("payment-summary"));
    expect(summary.getByText("100 XLM")).toBeTruthy();
    expect(summary.getByText(RECIPIENT)).toBeTruthy();
    expect(summary.getByRole("link").getAttribute("href")).toContain(`/testnet/tx/${lastHash()}`);
    expect(screen.queryByRole("button", { name: /QUOTE|SIGN/ })).toBeNull();
    await press("Make another payment");
    expect(field().value).toBe("");
  });
});

describe("reload", () => {
  const reload = async (page: { unmount: () => void }) => {
    page.unmount();
    await pass();
    return open();
  };
  it("while a quote is shown: restores the amount and asks for approval again", async () => {
    const page = await open();
    type("12");
    await press(/GET QUOTE/);
    await reload(page);
    expect(state()).toBe("amount");
    expect(field().value).toBe("12");
    await pass(5_000);
    neverSigned();
    expect(calls("prepare")).toHaveLength(1);
  });
  it("while the wallet is open: follows the record, and never uses that signature", async () => {
    txStatus = () => "PENDING";
    const page = await open();
    type("12");
    await press(/GET QUOTE/);
    const late = holdSignature();
    await press("APPROVE AND SIGN");
    await reload(page);
    expect(state()).toBe("resolving");
    await late.resolve();
    await pass();
    expect(calls("submit")).toEqual([]);
    txStatus = () => "EXPIRED";
    await pass(2_000);
    expect(state()).toBe("expired");
    expect(record()).toBeNull();
  });
  it("after submitting: follows the payment to its end and shows it", async () => {
    txStatus = () => "PENDING";
    const page = await open();
    type("12");
    await press(/GET QUOTE/);
    await press("APPROVE AND SIGN");
    const again = await reload(page);
    expect(state()).toBe("confirming");
    txStatus = () => "SUCCESS";
    await pass(2_000);
    expect(state()).toBe("paid");
    await reload(again);
    expect(state()).toBe("paid");
    expect(within(screen.getByTestId("payment-summary")).getByText("12 XLM")).toBeTruthy();
  });
  it("shows the hash alone without this tab's copy, and never trusts a copy of another payment", async () => {
    localStorage.setItem(KEY, JSON.stringify({ txHash: "d".repeat(64) }));
    sessionStorage.setItem(
      SUMMARY,
      JSON.stringify({ amount: "1", link: null, quote: { hash: "e".repeat(64), terms } }),
    );
    await open();
    await pass(2_000);
    expect(state()).toBe("paid");
    expect(screen.getByTestId("payment-hash").textContent).toBe("d".repeat(64));
    expect(screen.queryByText(RECIPIENT)).toBeNull();
  });
  it("keeps a final result that arrives after the payer left the page", async () => {
    let answer!: () => void;
    submitAnswer = () =>
      new Promise((resolve) => {
        answer = () => resolve(reply({ txHash: lastHash(), status: "SUCCESS" }));
      });
    const page = await open();
    type("12");
    await press(/GET QUOTE/);
    await press("APPROVE AND SIGN");
    page.unmount();
    await act(async () => answer());
    await pass();
    await open();
    expect(record()).toBeNull();
    expect(state()).toBe("paid");
    expect(screen.queryByRole("button", { name: /QUOTE/ })).toBeNull();
  });
  it("stores no transaction, signed or not", async () => {
    await quoted();
    await press("APPROVE AND SIGN");
    const stored = JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
    expect(stored).not.toContain("AAAA");
  });
});

describe("Lantern's own frame", () => {
  const origin = "https://android.golantern.xyz";
  let signReply: "sign" | "reject";
  let sent: string[];
  let account: string;
  /** Replaces the frame's own answer to an account read. */
  let onRead: ((answer: () => void) => void) | null;
  let working: () => void;
  beforeEach(() => {
    signReply = "sign";
    account = payer.publicKey();
    onRead = null;
    sent = [];
    const listeners = new Set<(event: MessageEvent) => void>();
    const parent = {
      postMessage: (message: Record<string, string>) => {
        sent.push(message.type!);
        const answer = (data: object) =>
          listeners.forEach((fn) => fn({ data, source: parent, origin } as never));
        if (message.type === "lantern:getPublicKey") {
          const identity = () =>
            answer({ type: "lantern:publicKey", publicKey: account, network: "TESTNET" });
          working = () => answer({ type: "lantern:connecting" });
          return onRead ? onRead(identity) : identity();
        }
        answer({ type: "lantern:signing", id: message.id });
        answer(
          signReply === "reject"
            ? { type: "lantern:signRejected", id: message.id }
            : {
                type: "lantern:xdrSigned",
                id: message.id,
                signedXdr: signedBy(message.xdr!).signedTxXdr,
              },
        );
      },
    };
    mocks.frame = {
      parent,
      location: { ancestorOrigins: [origin] },
      document: { referrer: `${origin}/apps` },
      addEventListener: (_: string, fn: (event: MessageEvent) => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: (event: MessageEvent) => void) => listeners.delete(fn),
    } as unknown as Window;
  });
  it("signs after approval; a refusal releases the record and the next attempt reads the account again", async () => {
    await quoted();
    expect(sent).toEqual(["lantern:getPublicKey"]);
    signReply = "reject";
    await press("APPROVE AND SIGN");
    expect(state()).toBe("quoted");
    expect(record()).toBeNull();
    signReply = "sign";
    sent = [];
    await press("APPROVE AND SIGN");
    expect(sent.slice(0, 3)).toEqual([
      "lantern:getPublicKey",
      "lantern:getPublicKey",
      "lantern:signXdr",
    ]);
    await pass(2_000);
    expect(state()).toBe("paid");
    expect(mocks.kit).not.toHaveBeenCalled();
  });
  it("is not asked to sign after a slow account read, such as while it waits to be unlocked", async () => {
    await quoted();
    await pass(44_300);
    onRead = (answer) => {
      working();
      setTimeout(answer, 5_750);
    };
    await press("APPROVE AND SIGN");
    expect(record()).toMatchObject({ phase: "signing" });
    await pass(5_750);
    expect(sent).not.toContain("lantern:signXdr");
    expect(record()).toBeNull();
    expect(state()).toBe("expired");
  });
  it("is not asked to sign when the page was paused during the read, answered on resume", async () => {
    await quoted();
    let answer!: () => void;
    onRead = (identity) => {
      working();
      answer = identity;
    };
    await press("APPROVE AND SIGN");
    vi.setSystemTime(Date.now() + 120_000);
    await act(async () => answer());
    expect(sent).not.toContain("lantern:signXdr");
    expect(record()).toBeNull();
    expect(state()).toBe("expired");
  });
  it("does not sign with another account for the same quote", async () => {
    await quoted();
    signReply = "reject";
    await press("APPROVE AND SIGN");
    account = Keypair.random().publicKey();
    sent = [];
    await press("APPROVE AND SIGN");
    expect(sent).toEqual(["lantern:getPublicKey"]);
    expect(screen.getByRole("alert").textContent).toMatch(/This quote is for/);
    expect(record()).toBeNull();
  });
  it("passes the attempt's abort signal to the wallet", async () => {
    const getAddress = vi.spyOn(LanternWallet.prototype, "getAddress");
    const signTransaction = vi.spyOn(LanternWallet.prototype, "signTransaction");
    await quoted();
    await press("APPROVE AND SIGN");
    expect(getAddress.mock.calls[0]![0]!.signal).toBeInstanceOf(AbortSignal);
    expect(signTransaction.mock.calls[0]![1].signal).toBeInstanceOf(AbortSignal);
  });
});

describe("a phone wallet over WalletConnect", () => {
  const TOPIC = "phone-topic";
  let ask: ReturnType<typeof vi.fn<(request: PhoneRequest) => Promise<{ signedXDR: string }>>>;
  type PhoneRequest = { topic: string; request: { params: { xdr: string } } };
  let sessions: object[];
  const dialog = () => screen.queryByRole("dialog");
  beforeEach(() => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    ask = vi.fn(async ({ request }) => ({ signedXDR: signedBy(request.params.xdr).signedTxXdr }));
    sessions = [
      {
        topic: TOPIC,
        expiry: NOW / 1000 + 86_400,
        namespaces: {
          stellar: {
            accounts: [`stellar:testnet:${payer.publicKey()}`],
            methods: ["stellar_signXDR"],
          },
        },
      },
    ];
    mocks.kit.mockReturnValue({
      kit: {},
      client: { session: { values: sessions }, request: ask },
      modal: {},
      module: {},
      mobile: true,
    });
    saveWallet("testnet", {
      walletId: "freighter",
      address: payer.publicKey(),
      topic: TOPIC,
    });
  });
  it("shows the quote first, then asks the approved session and pays", async () => {
    await quoted();
    expect(dialog()).toBeNull();
    expect(ask).not.toHaveBeenCalled();
    await press("APPROVE AND SIGN");
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0]![0]).toMatchObject({
      topic: TOPIC,
      request: { params: { xdr: prepared[0] } },
    });
    await pass(2_000);
    expect(state()).toBe("paid");
    expect(dialog()).toBeNull();
  });
  const HINT =
    "Nothing to approve in Freighter? Close it completely, open it again, then get a new quote.";
  it("says what to do when Freighter shows nothing, in the dialog and behind it, and frees nothing", async () => {
    txStatus = () => "PENDING";
    ask.mockImplementationOnce(() => new Promise(() => {}));
    await quoted();
    expect(text()).not.toContain(HINT);
    await press("APPROVE AND SIGN");
    expect(within(dialog()!).getByText(HINT)).toBeTruthy();
    await press("Hide");
    expect(dialog()).toBeNull();
    expect(screen.getByText(HINT)).toBeTruthy();
    await pass(30_000);
    expect(state()).toBe("signing");
    expect(record()).toMatchObject({ txHash: lastHash(), phase: "signing" });
    expect(screen.queryByRole("button", { name: /QUOTE|SIGN|amount/ })).toBeNull();
    await pass(20_000);
    // Someone stuck in the app often comes back only now.
    expect(state()).toBe("resolving");
    expect(screen.getByText(HINT)).toBeTruthy();
    expect(record()).toMatchObject({ phase: "signing" });
    expect(screen.queryByRole("button", { name: /QUOTE|SIGN|amount/ })).toBeNull();
    expect(calls("prepare")).toHaveLength(1);
    txStatus = () => "EXPIRED";
    await pass(2_000);
    expect(state()).toBe("expired");
    expect(screen.getByText(HINT)).toBeTruthy();
    // A new quote that runs out unsigned is not about that request.
    await press("GET A NEW QUOTE");
    expect(text()).not.toContain(HINT);
    await pass(45_000);
    expect(state()).toBe("expired");
    expect(text()).not.toContain(HINT);
  });
  it("drops the advice when the payer changes the amount", async () => {
    txStatus = () => "PENDING";
    ask.mockImplementationOnce(() => new Promise(() => {}));
    await quoted();
    await press("APPROVE AND SIGN");
    await pass(50_500);
    txStatus = () => "EXPIRED";
    await pass(4_000);
    expect(text()).toContain(HINT);
    await press("Change amount");
    expect(text()).not.toContain(HINT);
  });
  it("gives no advice once Freighter answered: a refusal in time, or an unclear error", async () => {
    txStatus = () => "PENDING";
    ask.mockRejectedValueOnce({ code: 5000, message: "User rejected" });
    await quoted();
    await press("APPROVE AND SIGN");
    expect(state()).toBe("quoted");
    expect(text()).not.toContain(HINT);
    ask.mockRejectedValueOnce(new Error("Something else"));
    await press("APPROVE AND SIGN");
    expect(state()).toBe("resolving");
    expect(text()).not.toContain(HINT);
    txStatus = () => "EXPIRED";
    await pass(2_000);
    expect(state()).toBe("expired");
    expect(text()).not.toContain(HINT);
  });
  it.each(["a refusal", "a signature"])(
    "drops the advice when %s arrives after the limit, and still frees nothing",
    async (what) => {
      txStatus = () => "PENDING";
      let answer!: () => void;
      ask.mockImplementationOnce(
        ({ request }) =>
          new Promise((resolve, reject) => {
            answer = () =>
              what === "a refusal"
                ? reject({ code: 5000, message: "User rejected" })
                : resolve({ signedXDR: signedBy(request.params.xdr).signedTxXdr });
          }),
      );
      await quoted();
      await press("APPROVE AND SIGN");
      await pass(50_500);
      expect(text()).toContain(HINT);
      await act(async () => answer());
      await pass();
      expect(state()).toBe("resolving");
      expect(text()).not.toContain(HINT);
      expect(record()).toMatchObject({ phase: "signing" });
      expect(calls("submit")).toEqual([]);
    },
  );
  it("gives no advice for an answer that came while the page was paused past the limit", async () => {
    txStatus = () => "PENDING";
    let answer!: () => void;
    ask.mockImplementationOnce(
      ({ request }) =>
        new Promise((resolve) => {
          answer = () => resolve({ signedXDR: signedBy(request.params.xdr).signedTxXdr });
        }),
    );
    await quoted();
    await press("APPROVE AND SIGN");
    vi.setSystemTime(Date.now() + 120_000);
    await act(async () => answer());
    await pass();
    expect(state()).toBe("resolving");
    expect(text()).not.toContain(HINT);
  });
  it("gives no advice when the quote expired without Freighter being asked", async () => {
    await quoted();
    await pass(45_000);
    expect(state()).toBe("expired");
    expect(text()).not.toContain(HINT);
  });
  it("gives no advice when the limit passed just before Freighter would have been asked", async () => {
    txStatus = () => "PENDING";
    await quoted();
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      setItem.call(this, key, value);
      if (key !== KEY) return;
      vi.setSystemTime(Date.now() + 120_000);
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await press("APPROVE AND SIGN");
    expect(state()).toBe("resolving");
    expect(ask).not.toHaveBeenCalled();
    expect(text()).not.toContain(HINT);
  });
  it("says how to go on when the session ended while the quote was shown", async () => {
    await quoted();
    sessions.length = 0;
    await press("APPROVE AND SIGN");
    expect(state()).toBe("quoted");
    expect(screen.getByRole("alert").textContent).toBe(
      "Your wallet connection ended or changed. Approve again to reconnect, or choose Use another wallet.",
    );
    button("Use another wallet");
    button("APPROVE AND SIGN");
    expect(ask).not.toHaveBeenCalled();
    expect(record()).toBeNull();
  });
  it("does not say to connect again when the session ended while it was signing", async () => {
    txStatus = () => "PENDING";
    ask.mockImplementationOnce(async ({ request }) => {
      sessions.length = 0;
      return { signedXDR: signedBy(request.params.xdr).signedTxXdr };
    });
    await quoted();
    await press("APPROVE AND SIGN");
    expect(state()).toBe("resolving");
    expect(screen.getByRole("alert").textContent).toBe(
      "Your wallet connection ended during this payment, so Paiflow didn’t use the signature.",
    );
    expect(record()).toMatchObject({ phase: "signing" });
  });
  it("gives no Freighter advice for another wallet app", async () => {
    saveWallet("testnet", { walletId: "lobstr", address: payer.publicKey(), topic: TOPIC });
    ask.mockImplementationOnce(() => new Promise(() => {}));
    await quoted();
    await press("APPROVE AND SIGN");
    expect(within(dialog()!).getByRole("button", { name: /LOBSTR TO SIGN/ })).toBeTruthy();
    expect(text()).not.toMatch(/nothing to approve/i);
    txStatus = () => "PENDING";
    await pass(50_500);
    expect(state()).toBe("resolving");
    expect(text()).not.toMatch(/nothing to approve/i);
  });
  it("closes its dialog at the time limit, and never submits a late signature", async () => {
    txStatus = () => "PENDING";
    let answer!: () => void;
    ask.mockImplementationOnce(
      ({ request }) =>
        new Promise((resolve) => {
          answer = () => resolve({ signedXDR: signedBy(request.params.xdr).signedTxXdr });
        }),
    );
    await quoted();
    await press("APPROVE AND SIGN");
    expect(within(dialog()!).getByRole("button", { name: /TO SIGN/ })).toBeTruthy();
    await pass(49_000);
    expect(dialog()).not.toBeNull();
    await pass(1_500);
    expect(dialog()).toBeNull();
    expect(state()).toBe("resolving");
    await act(async () => answer());
    await pass();
    expect(calls("submit")).toEqual([]);
    expect(record()).toMatchObject({ phase: "signing" });
  });
  it("lets the payer go on at once after a refusal in the app", async () => {
    ask.mockRejectedValueOnce({ code: 5000, message: "User rejected" });
    await quoted();
    await press("APPROVE AND SIGN");
    expect(state()).toBe("quoted");
    expect(record()).toBeNull();
    expect(dialog()).toBeNull();
  });
  it("records nothing when the session ended while the quote was shown", async () => {
    await quoted();
    sessions.length = 0;
    await press("APPROVE AND SIGN");
    expect(ask).not.toHaveBeenCalled();
    expect(record()).toBeNull();
    expect(state()).toBe("quoted");
  });
});

it("gives no phone advice for Freighter's browser extension", async () => {
  await quoted();
  holdSignature();
  await press("APPROVE AND SIGN");
  expect(text()).toContain("Waiting for Freighter");
  expect(text()).not.toMatch(/nothing to approve/i);
});

describe("layout", () => {
  // A sticky element stays in view only inside its own parent, so that must be the whole panel.
  const staysInView = (name: string) => {
    const bar = button(name).closest(".sticky")!;
    expect(bar.classList.contains("bottom-0")).toBe(true);
    expect(bar.parentElement!.classList.contains("glass-panel")).toBe(true);
  };
  it("keeps the main button in view, before and after the quote expires", async () => {
    await quoted();
    staysInView("APPROVE AND SIGN");
    await pass(45_000);
    staysInView("GET A NEW QUOTE");
  });
  it("puts a price change before the terms", async () => {
    await quoted();
    await pass(45_000);
    await press("GET A NEW QUOTE");
    expect(
      follows(screen.getByTestId("quote-change"), screen.getByTestId("swap-quote-preview")),
    ).toBe(true);
  });
  const follows = (first: Element, second: Element) =>
    Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
  it("puts the recipient straight after the guaranteed minimum and its note", async () => {
    terms.recipient = {
      ...terms.recipient,
      setting: { mode: "percentage", percentageBps: 5_000 },
      minimumStroops: "49500000",
      remainder: "always",
    };
    await quoted();
    const order = [...screen.getByTestId("swap-quote-preview").querySelectorAll("[data-testid]")]
      .map((element) => (element as HTMLElement).dataset.testid)
      .slice(0, 3);
    expect(order).toEqual(["recipient-minimum", "quote-remainder", "quote-recipient"]);
  });
  it("puts the trustline warning before the terms", async () => {
    await open(
      Promise.resolve([
        {
          nodeId: "pay",
          address: RECIPIENT,
          status: "no_trustline",
          assetCode: "USDC",
          assetIssuer: RECIPIENT,
          otherIssuers: [],
        },
      ]) as unknown as Parameters<typeof open>[0],
    );
    type("1");
    await press(/GET QUOTE/);
    expect(
      follows(screen.getByTestId("trustline-warnings"), screen.getByTestId("swap-quote-preview")),
    ).toBe(true);
  });
});

describe("accessibility", () => {
  const scan = async () => {
    vi.useRealTimers();
    const { violations } = await axe.run(document.body, {
      rules: { region: { enabled: false } },
    });
    expect(violations.map(({ id, nodes }) => [id, nodes.map((n) => n.html)])).toEqual([]);
  };
  it("amount", async () => {
    await open();
    await scan();
  });
  it("quote, with focus on its heading", async () => {
    await quoted();
    expect(document.activeElement).toBe(screen.getByTestId("swap-payment-state"));
    await scan();
  });
  it.each<[string, number]>([
    ["expiring", 36_000],
    ["expired", 45_000],
  ])("%s quote", async (_name, wait) => {
    await quoted();
    await pass(wait);
    await scan();
  });
  it("new quote with a price change", async () => {
    await quoted();
    await pass(45_000);
    terms.estimatedOutStroops = "100000005";
    await press("GET A NEW QUOTE");
    await scan();
  });
  it("paid", async () => {
    await quoted();
    await press("APPROVE AND SIGN");
    await pass(2_000);
    await scan();
  });
  it("refused deployment: no way to pay", async () => {
    render(<SwapPaymentUnavailable flowName="Coffee" network="testnet" />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByTestId("network-chip").textContent).toContain("TESTNET");
    await scan();
  });
});
