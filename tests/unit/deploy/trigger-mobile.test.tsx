import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  init: vi.fn(),
  connect: vi.fn(),
  request: vi.fn(),
  setSession: vi.fn(),
  getAddress: vi.fn(),
  sign: vi.fn(),
  poll: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("@/lib/analytics/client", () => ({ track: vi.fn() }));
vi.mock("@/lib/wallet-tracking", () => ({ trackWalletConnection: vi.fn() }));
vi.mock("@/lib/hooks/use-poll-tx-status", () => ({ usePollTxStatus: () => mocks.poll }));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));
vi.mock("@walletconnect/sign-client", () => ({ SignClient: { init: mocks.init } }));
vi.mock("@walletconnect/modal", () => ({ WalletConnectModal: class {} }));
vi.mock("@creit.tech/stellar-wallets-kit", () => ({
  StellarWalletsKit: class {
    getAddress = mocks.getAddress;
    signTransaction = mocks.sign;
    setWallet() {}
  },
  FreighterModule: class {},
  WalletNetwork: {
    TESTNET: "Test SDF Network ; September 2015",
    PUBLIC: "Public Global Stellar Network ; September 2015",
  },
}));
vi.mock("@creit.tech/stellar-wallets-kit/modules/walletconnect.module", () => ({
  WalletConnectModule: class {
    setSession = mocks.setSession;
  },
  WalletConnectAllowedMethods: { SIGN: "stellar_signXDR" },
}));
// Component tests focus on gesture/session routing. The node wallet-signature
// and wallet-connect-connection suites verify real envelopes cryptographically.
vi.mock("@/lib/stellar/wallet-signature", () => ({
  assertWalletNetwork: vi.fn(),
  assertSignedWalletTransaction: vi.fn(),
  preparedWalletTransactionHash: () => "a".repeat(64),
  signedWalletTransactionHash: () => "a".repeat(64),
}));
const address = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const hash = "a".repeat(64);
function session(topic = "approved-topic", pairingTopic = "approved-pairing") {
  return {
    topic,
    pairingTopic,
    expiry: Math.floor(Date.now() / 1000) + 3600,
    namespaces: {
      stellar: { accounts: [`stellar:testnet:${address}`], methods: ["stellar_signXDR"] },
    },
    peer: { metadata: { name: "Freighter" } },
  };
}
let sessions: ReturnType<typeof session>[];
let open: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  sessions = [];
  vi.stubEnv("NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID", "test-project");
  vi.stubGlobal("navigator", {
    locks: {
      request: async (_key: string, _options: unknown, callback: (lock: object) => Promise<void>) =>
        callback({}),
    },
  });
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal("fetch", mocks.fetch);
  open = vi.spyOn(window, "open").mockImplementation(() => null);
  mocks.init.mockResolvedValue({
    session: { values: sessions },
    connect: mocks.connect,
    request: mocks.request,
  });
  mocks.connect.mockResolvedValue({
    uri: `wc:new-pairing@2?expiryTimestamp=${Math.floor(Date.now() / 1000) + 300}`,
    approval: () => new Promise(() => {}),
  });
  mocks.getAddress.mockResolvedValue({ address });
  mocks.sign.mockResolvedValue({ signedTxXdr: "signed" });
  mocks.request.mockResolvedValue({ signedXDR: "signed" });
  mocks.poll.mockResolvedValue({ status: "SUCCESS" });
  mocks.fetch.mockResolvedValue({
    ok: true,
    json: async () => ({
      data: {
        xdr: "unsigned",
        networkPassphrase: "Test SDF Network ; September 2015",
        txHash: hash,
      },
    }),
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
async function mount(props: { amount?: string; disabled?: boolean } = {}) {
  const { TriggerButton } = await import("@/components/deploy/trigger-button");
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <TriggerButton deploymentId="deployment-id" network="testnet" amount="1000000" {...props} />,
    );
  });
  return view;
}
async function picker() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /connect wallet & trigger/i }));
  });
}
function remember() {
  localStorage.setItem(
    "paiflow_mobile_wallet:testnet",
    JSON.stringify({ topic: "approved-topic", walletId: "freighter", address }),
  );
}

describe("mobile trigger using the shared wallet kit", () => {
  it("pre-warms once and opens a fresh pairing synchronously in the wallet tap", async () => {
    await mount();
    await picker();
    expect(mocks.init).toHaveBeenCalledOnce();
    const walletButtons = screen
      .getAllByRole("button")
      .filter((button) => ["Freighter", "LOBSTR", "xBull"].includes(button.textContent ?? ""));
    expect(walletButtons.map((button) => button.textContent)).toEqual([
      "Freighter",
      "LOBSTR",
      "xBull",
    ]);
    expect(walletButtons.map((button) => button.querySelector("img")?.getAttribute("src"))).toEqual(
      [
        "https://stellar.creit.tech/wallet-icons/freighter.png",
        "https://stellar.creit.tech/wallet-icons/lobstr.png",
        "https://stellar.creit.tech/wallet-icons/xbull.png",
      ],
    );
    expect(screen.queryByRole("button", { name: "Lantern" })).toBeNull();
    expect(mocks.connect).toHaveBeenCalledWith({
      requiredNamespaces: {
        stellar: {
          chains: ["stellar:testnet"],
          methods: ["stellar_signXDR"],
          events: [],
        },
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Freighter" }));
    expect(open).toHaveBeenCalledOnce();
    expect(open.mock.calls[0]?.[0]).toContain(encodeURIComponent("wc:new-pairing@2?"));
    expect(JSON.parse(sessionStorage.getItem("paiflow_pending_wc")!)).toMatchObject({
      network: "testnet",
      walletId: "freighter",
      pairingTopic: "new-pairing",
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("draws the wallet list outside the blurred card, which confines fixed overlays in Safari", async () => {
    const { TriggerButton } = await import("@/components/deploy/trigger-button");
    await act(async () => {
      render(
        <div className="glass-panel">
          <TriggerButton deploymentId="deployment-id" network="testnet" amount="1000000" />
        </div>,
      );
    });
    await picker();
    const dialog = screen.getByRole("dialog", { name: "Select Wallet" });
    expect(dialog.closest(".glass-panel")).toBeNull();
    expect(dialog.parentElement!.parentElement).toBe(document.body);
    // Still React's own tap handler, so the wallet opens before anything is awaited.
    fireEvent.click(screen.getByRole("button", { name: "Freighter" }));
    expect(open).toHaveBeenCalledOnce();
  });

  it("moves focus into the list, keeps it there, and returns it to the payment button", async () => {
    await mount();
    await picker();
    const dialog = screen.getByRole("dialog", { name: "Select Wallet" });
    const cancel = screen.getByRole("button", { name: "Cancel" });
    const first = screen.getByRole("button", { name: "Freighter" });
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(dialog, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(cancel);
    fireEvent.keyDown(cancel, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: /connect wallet & trigger/i }),
    );
    expect(open).not.toHaveBeenCalled();
  });

  it("stays open and keeps focus inside while a wallet holds the connection", async () => {
    await mount();
    await picker();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Freighter" })));
    expect(screen.getByRole("status").textContent).toContain("Waiting for freighter…");
    fireEvent.keyDown(document.body, { key: "Escape" });
    const dialog = screen.getByRole("dialog");
    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(document.activeElement).toBe(dialog);
  });

  it("prepares and sends through a remembered connection before offering its wallet", async () => {
    sessions.push(session());
    remember();
    let answer!: (value: { signedXDR: string }) => void;
    mocks.request.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    let sent!: (event: object) => void;
    mocks.init.mockResolvedValue({
      session: { values: sessions },
      connect: mocks.connect,
      request: mocks.request,
      on: (_name: string, listener: typeof sent) => (sent = listener),
      off: vi.fn(),
    });
    await mount();
    await picker();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /send with/i }));
    });
    expect(mocks.request).toHaveBeenCalledWith({
      topic: "approved-topic",
      chainId: "stellar:testnet",
      request: { method: "stellar_signXDR", params: { xdr: "unsigned" } },
    });
    // A phone may pause this page once the app opens (#1370), so neither the page nor the
    // user can leave for the wallet until the request has gone out.
    expect(open).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /open freighter to sign/i })).toBeNull();
    const told = () => screen.queryAllByRole("status").map((status) => status.textContent);
    expect(told()).toContain("Sending the request to your wallet. Stay on this page for a moment.");
    const { toast } = await import("sonner");
    expect(toast.info).not.toHaveBeenCalledWith("Awaiting signature...");
    await act(async () =>
      sent({ topic: "approved-topic", request: { params: { xdr: "unsigned" } } }),
    );
    expect(toast.info).toHaveBeenCalledWith("Awaiting signature...");
    expect(told().join()).not.toContain("Sending the request");
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Approve in Freighter" })).getByRole("button", {
        name: /open freighter to sign/i,
      }),
    );
    // In the tap itself: Android ignores a later navigation.
    expect(open).toHaveBeenCalledOnce();
    expect(open.mock.calls[0]!.slice(0, 2)).toEqual(["freighterwallet://wc-redirect", "_self"]);
    await act(async () => answer({ signedXDR: "signed" }));
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.poll).toHaveBeenCalledWith("deployment-id", hash);
    expect(mocks.init).toHaveBeenCalledOnce();
  });

  it("asks to connect again when another tab forgot or replaced the wallet it names", async () => {
    sessions.push(session());
    remember();
    await mount();
    await picker();
    localStorage.removeItem("paiflow_mobile_wallet:testnet");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /send with/i }));
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Freighter" })).toBeDefined();
  });

  it("forgets the wallet on Use another wallet without ending its connection", async () => {
    sessions.push(session());
    remember();
    await mount();
    await picker();
    const dialog = within(screen.getByRole("dialog"));
    await act(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "Use another wallet" }));
    });
    expect(localStorage.getItem("paiflow_mobile_wallet:testnet")).toBeNull();
    expect(dialog.getByRole("button", { name: "Freighter" })).toBeDefined();
    expect(sessions).toHaveLength(1);
  });

  it("uses a wallet saved by another signing screen after this page loaded", async () => {
    await mount();
    sessions.push(session());
    remember();
    await picker();
    expect(screen.getByRole("button", { name: /send with/i }).title).toBe(address);
  });

  it("rechecks an expired remembered session before navigating or signing", async () => {
    sessions.push(session());
    remember();
    await mount();
    await picker();
    sessions[0]!.expiry = Math.floor(Date.now() / 1000) - 1;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /send with/i }));
    });
    expect(open).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Freighter" })).toBeDefined();
  });

  it("resumes the exact pending pairing after a wallet return instead of an older stored session", async () => {
    sessions.push(session("older-topic", "older-pairing"), session());
    sessionStorage.setItem(
      "paiflow_pending_wc",
      JSON.stringify({
        boundAction: JSON.stringify([
          "deployment-id",
          "testnet",
          "1000000",
          "trigger",
          null,
          false,
        ]),
        network: "testnet",
        timestamp: Date.now(),
        walletId: "freighter",
        pairingTopic: "approved-pairing",
      }),
    );
    await mount();
    expect(mocks.init).toHaveBeenCalledOnce();
    expect(mocks.request).toHaveBeenCalledWith({
      topic: "approved-topic",
      chainId: "stellar:testnet",
      request: { method: "stellar_signXDR", params: { xdr: "unsigned" } },
    });
    expect(mocks.setSession).not.toHaveBeenCalled();
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.poll).toHaveBeenCalledWith("deployment-id", hash);
    expect(sessionStorage.getItem("paiflow_pending_wc")).toBeNull();
    expect(JSON.parse(localStorage.getItem("paiflow_mobile_wallet:testnet")!)).toMatchObject({
      topic: "approved-topic",
      address,
    });
  });

  it("closing the pre-warmed picker does not submit or discard its usable pairing", async () => {
    await mount();
    await picker();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    await picker();
    expect((screen.getByRole("button", { name: "Freighter" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect(mocks.connect).toHaveBeenCalledOnce();
  });

  it("routes a fresh approval to its exact topic despite older same-account sessions", async () => {
    let approve!: (value: { topic: string }) => void;
    const approval = new Promise<{ topic: string }>((resolve) => {
      approve = resolve;
    });
    mocks.connect.mockResolvedValue({
      uri: `wc:new-pairing@2?expiryTimestamp=${Math.floor(Date.now() / 1000) + 300}`,
      approval: () => approval,
    });
    sessions.push(session("older-topic", "older-pairing"));
    await mount();
    await picker();
    await act(async () => {
      const freighter = screen.getByRole("button", { name: "Freighter" });
      fireEvent.click(freighter);
      fireEvent.click(freighter);
    });
    expect(open).toHaveBeenCalledOnce();
    expect(mocks.request).not.toHaveBeenCalled();
    await act(async () => {
      sessions.push(session("fresh-topic", "new-pairing"));
      approve({ topic: "fresh-topic" });
    });
    expect(mocks.request).toHaveBeenCalledExactlyOnceWith({
      topic: "fresh-topic",
      chainId: "stellar:testnet",
      request: { method: "stellar_signXDR", params: { xdr: "unsigned" } },
    });
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.poll).toHaveBeenCalledWith("deployment-id", hash);
  });

  it("does not prepare or sign after a fresh approval returns to an unmounted action", async () => {
    let approve!: (value: { topic: string }) => void;
    const approval = new Promise<{ topic: string }>((resolve) => {
      approve = resolve;
    });
    mocks.connect.mockResolvedValue({
      uri: `wc:new-pairing@2?expiryTimestamp=${Math.floor(Date.now() / 1000) + 300}`,
      approval: () => approval,
    });
    const view = await mount();
    await picker();
    fireEvent.click(screen.getByRole("button", { name: "Freighter" }));
    await act(async () => {});
    view.unmount();
    await act(async () => {
      sessions.push(session("fresh-topic", "new-pairing"));
      approve({ topic: "fresh-topic" });
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
    expect(localStorage.getItem("paiflow_contract_call_pending:deployment-id:testnet")).toBeNull();
  });

  it.each(["legacy", "different-amount", "disabled"])(
    "never resumes a %s wallet-return marker into signing",
    async (kind) => {
      sessions.push(session());
      sessionStorage.setItem(
        "paiflow_pending_wc",
        JSON.stringify({
          ...(kind === "legacy"
            ? {}
            : {
                boundAction: JSON.stringify([
                  "deployment-id",
                  "testnet",
                  kind === "different-amount" ? "2" : "1000000",
                  "trigger",
                  null,
                  false,
                ]),
              }),
          network: "testnet",
          timestamp: Date.now(),
          walletId: "freighter",
          pairingTopic: "approved-pairing",
        }),
      );
      await mount({ disabled: kind === "disabled" });
      expect(mocks.fetch).not.toHaveBeenCalled();
      expect(mocks.request).not.toHaveBeenCalled();
      expect(mocks.sign).not.toHaveBeenCalled();
    },
  );

  it("does not resume an ambiguous pairing into any approved session", async () => {
    sessions.push(session(), session("second-topic", "approved-pairing"));
    sessionStorage.setItem(
      "paiflow_pending_wc",
      JSON.stringify({
        boundAction: JSON.stringify([
          "deployment-id",
          "testnet",
          "1000000",
          "trigger",
          null,
          false,
        ]),
        network: "testnet",
        timestamp: Date.now(),
        walletId: "freighter",
        pairingTopic: "approved-pairing",
      }),
    );
    await mount();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("paiflow_pending_wc")).toBeNull();
  });

  it("consumes a handed-off pairing before a cancelled late approval can be reused for another wallet", async () => {
    let approve!: (session: { topic: string }) => void;
    const approval = new Promise<{ topic: string }>((resolve) => {
      approve = resolve;
    });
    mocks.connect.mockResolvedValueOnce({
      uri: `wc:consumed-pairing@2?expiryTimestamp=${Math.floor(Date.now() / 1000) + 300}`,
      approval: () => approval,
    });
    const view = await mount();
    await picker();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Freighter" })));
    const { TriggerButton } = await import("@/components/deploy/trigger-button");
    await act(async () =>
      view.rerender(
        <TriggerButton deploymentId="deployment-id" network="testnet" amount="2000000" />,
      ),
    );
    await act(async () => {
      sessions.push(session("old-freighter-topic", "consumed-pairing"));
      approve({ topic: "old-freighter-topic" });
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
    await picker();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "LOBSTR" })));
    expect(mocks.request.mock.calls.map((call) => call[0].topic)).not.toContain(
      "old-freighter-topic",
    );
    expect(mocks.connect).toHaveBeenCalledTimes(2);
    expect(open.mock.calls[1]?.[0]).toContain(encodeURIComponent("wc:new-pairing@2?"));
    expect(JSON.parse(sessionStorage.getItem("paiflow_pending_wc")!).walletId).toBe("lobstr");
  });

  it("requires a fresh pairing after a handed-off approval times out", async () => {
    await mount();
    await picker();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Freighter" })));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await picker();
    expect(mocks.connect).toHaveBeenCalledTimes(2);
    expect((screen.getByRole("button", { name: "LOBSTR" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  const pendingKey = "paiflow_contract_call_pending:deployment-id:testnet";
  const unsigned = JSON.stringify({
    txHash: hash,
    phase: "signing",
    attemptId: "11111111-1111-4111-8111-111111111111",
  });
  const payButton = () =>
    screen.getByRole("button", { name: /connect wallet & trigger/i }) as HTMLButtonElement;

  it("lets the payer start again once an unsigned payment is proven expired", async () => {
    localStorage.setItem(pendingKey, unsigned);
    mocks.poll.mockResolvedValue({ status: "EXPIRED" });
    await mount();
    expect(mocks.poll).toHaveBeenCalledWith("deployment-id", hash);
    expect(localStorage.getItem(pendingKey)).toBeNull();
    expect(payButton().disabled).toBe(false);
    expect(screen.queryByText(/outcome is/i)).toBeNull();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("keeps blocking a second payment while the first is only unknown", async () => {
    localStorage.setItem(pendingKey, unsigned);
    mocks.poll.mockRejectedValue(new Error("Timed out waiting for finality"));
    await mount();
    expect(localStorage.getItem(pendingKey)).toBe(unsigned);
    expect(payButton().disabled).toBe(true);
    expect(screen.getByText(/signing outcome is still unknown/i)).toBeTruthy();
  });

  it("releases the payment when Freighter reports that the user cancelled it", async () => {
    mocks.connect.mockResolvedValueOnce({
      uri: `wc:cancelled-pairing@2?expiryTimestamp=${Math.floor(Date.now() / 1000) + 300}`,
      approval: async () => {
        sessions.push(session("cancelled-topic", "cancelled-pairing"));
        return { topic: "cancelled-topic" };
      },
    });
    mocks.request.mockRejectedValueOnce({ code: 5000, message: "User rejected" });
    await mount();
    await picker();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Freighter" })));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(mocks.request).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(pendingKey)).toBeNull();
    expect(payButton().disabled).toBe(false);
  });
});

describe.each([
  {
    kind: "payment",
    props: {},
    key: "paiflow_contract_call_pending:deployment-id:testnet",
    submitPath: "/submit-trigger",
    statusUrl: `/api/deployments/deployment-id/tx-status?txHash=${hash}`,
    expired: { status: "EXPIRED", txHash: hash },
    failed: { status: "FAILED", txHash: hash },
  },
  {
    kind: "allowance",
    props: { mode: "allowance", templateKind: "SUBSCRIPTION" } as const,
    key: "paiflow_allowance_pending:deployment-id:testnet",
    submitPath: "/subscription-allowance/submit",
    statusUrl: "/api/deployments/deployment-id/subscription-allowance/status?intent=an%20intent",
    expired: { status: "FAILED", expired: true, txHash: hash },
    failed: { status: "FAILED", txHash: hash },
  },
])(
  "waiting for the wallet app: $kind (#1387)",
  ({ kind, props, key, submitPath, statusUrl, expired, failed }) => {
    const CHECK_MS = 15_000;
    const pending = { status: "PENDING", txHash: hash };
    let status: () => unknown;
    let answer: { resolve: (value: unknown) => void; reject: (error: unknown) => void };
    let sent: (event: object) => void;
    let visibility: string;

    beforeEach(() => {
      sessions.push(session());
      remember();
      status = () => pending;
      visibility = "visible";
      vi.spyOn(document, "visibilityState", "get").mockImplementation(
        () => visibility as DocumentVisibilityState,
      );
      mocks.request.mockImplementation(
        () => new Promise((resolve, reject) => (answer = { resolve, reject })),
      );
      mocks.init.mockResolvedValue({
        session: { values: sessions },
        connect: mocks.connect,
        request: mocks.request,
        on: (_name: string, listener: typeof sent) => (sent = listener),
        off: vi.fn(),
      });
      mocks.fetch.mockImplementation(async (url: string) => ({
        ok: true,
        status: 200,
        json: async () => ({
          data:
            url === statusUrl
              ? await status()
              : {
                  xdr: "unsigned",
                  networkPassphrase: "Test SDF Network ; September 2015",
                  txHash: hash,
                  intent: "an intent",
                },
        }),
      }));
    });
    const calls = (end: string) =>
      mocks.fetch.mock.calls.filter(([url]) => String(url).endsWith(end)).length;
    const startButton = () =>
      screen.getByRole("button", { name: /connect wallet &/i }) as HTMLButtonElement;
    const page = () => document.body.textContent ?? "";
    const dialog = () => screen.queryByRole("dialog", { name: "Approve in Freighter" });
    const openButtons = () => screen.queryAllByRole("button", { name: "OPEN FREIGHTER TO SIGN" });
    const wait = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
    const reportSent = () =>
      act(async () => sent({ topic: "approved-topic", request: { params: { xdr: "unsigned" } } }));
    async function returnToPage() {
      visibility = "visible";
      await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    }
    async function start({ send = true } = {}) {
      const { TriggerButton } = await import("@/components/deploy/trigger-button");
      let view!: ReturnType<typeof render>;
      await act(async () => {
        view = render(
          <TriggerButton
            deploymentId="deployment-id"
            network="testnet"
            amount="1000000"
            {...props}
          />,
        );
      });
      await act(async () => fireEvent.click(startButton()));
      await act(async () => fireEvent.click(screen.getByRole("button", { name: /with GBBD47/i })));
      expect(mocks.request).toHaveBeenCalledOnce();
      if (send) await reportSent();
      return view;
    }
    function expectHeld() {
      expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({
        txHash: hash,
        phase: "signing",
      });
      expect(page()).not.toContain("safely try again");
    }
    function expectReleased() {
      expect(localStorage.getItem(key)).toBeNull();
      expect(page()).toContain("That request expired and never went through.");
      expect(page()).not.toContain("Waiting for");
      expect(dialog()).toBeNull();
      expect(openButtons()).toHaveLength(0);
      expect(startButton().disabled).toBe(false);
    }

    it("keeps the payer here until the request is sent, then opens the wallet in the tap", async () => {
      await start({ send: false });
      expect(dialog()!.textContent).toContain("Stay on this page");
      expect(openButtons()).toHaveLength(0);
      expect(page()).not.toContain("Waiting for");
      await reportSent();
      const tap = within(dialog()!).getByRole("button", { name: "OPEN FREIGHTER TO SIGN" });
      fireEvent.click(tap);
      expect(open.mock.calls.map((call: unknown[]) => call[0])).toEqual([
        "freighterwallet://wc-redirect",
      ]);
    });

    it("cancels nothing when hidden, and still leads back to the wallet", async () => {
      await start();
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Hide" })));
      expect(dialog()).toBeNull();
      expectHeld();
      expect(openButtons()).toHaveLength(1);
      const processing = screen.getByRole("button", { name: /processing/i });
      expect(
        openButtons()[0]!.compareDocumentPosition(processing) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      fireEvent.click(openButtons()[0]!);
      expect(open).toHaveBeenCalledExactlyOnceWith("freighterwallet://wc-redirect", "_self");
      await act(async () => answer.resolve({ signedXDR: "signed" }));
      expect(calls(submitPath)).toBe(1);
      expect(openButtons()).toHaveLength(0);
    });

    it("says it is waiting, and calls the outcome unknown only once the answer is lost", async () => {
      await start();
      expect(page()).toContain(`Waiting for Freighter. Approve the ${kind} there to continue.`);
      expect(page()).not.toMatch(/outcome is/i);
      expect(screen.queryByRole("button", { name: /check .* status/i })).toBeNull();
      await act(async () => answer.reject(new Error("connection lost")));
      expectHeld();
      expect(page()).toContain(`Signing outcome is unknown for ${hash}`);
      expect(page()).not.toContain("Waiting for");
      expect(dialog()).toBeNull();
      const check = screen.getByRole("button", { name: /check .* status/i }) as HTMLButtonElement;
      expect(check.disabled).toBe(false);
    });

    it("releases an expired request while the page stays open, and refuses a late signature", async () => {
      await start();
      await wait(CHECK_MS);
      expect(calls(statusUrl)).toBe(1);
      expectHeld();
      status = () => expired;
      await wait(CHECK_MS);
      expectReleased();
      await act(async () => answer.resolve({ signedXDR: "signed" }));
      expect(calls(submitPath)).toBe(0);
      expectReleased();
      // Nothing left to ask about.
      const asked = calls(statusUrl);
      await wait(CHECK_MS * 4);
      expect(calls(statusUrl)).toBe(asked);
    });

    it("doesn't let a late signature touch the attempt that replaced it", async () => {
      await start();
      const first = answer;
      status = () => expired;
      await wait(CHECK_MS);
      expectReleased();
      status = () => pending;
      await act(async () => fireEvent.click(startButton()));
      expect(page()).not.toContain("safely try again");
      await act(async () => fireEvent.click(screen.getByRole("button", { name: /with GBBD47/i })));
      await reportSent();
      const saved = localStorage.getItem(key);
      await act(async () => first.resolve({ signedXDR: "signed" }));
      expect(calls(submitPath)).toBe(0);
      expect(localStorage.getItem(key)).toBe(saved);
      expect(page()).toContain("Waiting for Freighter");
      await act(async () => answer.resolve({ signedXDR: "signed" }));
      expect(calls(submitPath)).toBe(1);
    });

    it("asks nothing while hidden, and checks once on return", async () => {
      await start();
      visibility = "hidden";
      status = () => expired;
      await wait(CHECK_MS * 4);
      expect(calls(statusUrl)).toBe(0);
      expectHeld();
      await returnToPage();
      expect(calls(statusUrl)).toBe(1);
      expectReleased();
    });

    it.each<[string, () => unknown]>([
      ["not found yet", () => pending],
      ["a network error", () => Promise.reject(new Error("offline"))],
      ["another transaction's expiry", () => ({ ...expired, txHash: "b".repeat(64) })],
      ["a failure that isn't proven expiry", () => failed],
    ])("holds through hours of %s", async (_name, reply) => {
      status = reply;
      await start();
      await wait(3 * 60 * 60 * 1000);
      await returnToPage();
      expect(calls(statusUrl)).toBeGreaterThan(2);
      expectHeld();
      expect(page()).toContain("Waiting for Freighter");
    });

    it("never releases once the signature was submitted", async () => {
      let reply!: (value: unknown) => void;
      status = () => new Promise((resolve) => (reply = resolve));
      mocks.poll.mockReturnValue(new Promise(() => {}));
      await start();
      await returnToPage();
      expect(calls(statusUrl)).toBe(1);
      await act(async () => answer.resolve({ signedXDR: "signed" }));
      await act(async () => reply(expired));
      status = () => expired;
      await wait(CHECK_MS * 4);
      expect(calls(statusUrl)).toBe(1);
      expect(calls(submitPath)).toBe(1);
      expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ phase: "submitted" });
      expect(page()).not.toContain("safely try again");
    });

    it("asks again after a check that never got an answer", async () => {
      const lost = new AbortController();
      const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(lost.signal);
      status = () =>
        new Promise((_resolve, reject) => lost.signal.addEventListener("abort", () => reject()));
      await start();
      await wait(CHECK_MS * 2);
      expect(calls(statusUrl)).toBe(1);
      expect(timeout).toHaveBeenCalledOnce();
      expect(mocks.fetch).toHaveBeenLastCalledWith(statusUrl, { signal: lost.signal });
      await act(async () => lost.abort());
      expectHeld();
      status = () => expired;
      await wait(CHECK_MS);
      expectReleased();
    });

    it("stops saying it is sending when the answer comes before the sent report", async () => {
      mocks.poll.mockReturnValue(new Promise(() => {}));
      await start({ send: false });
      expect(page()).toContain("Stay on this page");
      await act(async () => answer.resolve({ signedXDR: "signed" }));
      expect(calls(submitPath)).toBe(1);
      expect(page()).not.toContain("Stay on this page");
    });

    it("stops asking once the page is left, and keeps the record", async () => {
      const view = await start();
      view.unmount();
      expect(dialog()).toBeNull();
      status = () => expired;
      await wait(CHECK_MS * 4);
      await returnToPage();
      expect(calls(statusUrl)).toBe(0);
      expectHeld();
    });

    it("still releases at once when the payer declines", async () => {
      await start();
      await act(async () => answer.reject({ code: 5000, message: "User rejected" }));
      expect(localStorage.getItem(key)).toBeNull();
      expect(dialog()).toBeNull();
      expect(startButton().disabled).toBe(false);
      expect(calls(submitPath)).toBe(0);
    });
  },
);

describe.each(["trigger", "allowance"] as const)(
  "a wallet that refuses the connection on the %s page (#1356)",
  (mode) => {
    const title = "Freighter didn’t accept the connection";
    type Made = {
      uri: string;
      ready: () => Promise<void>;
      fail: () => Promise<void>;
      refuse: () => Promise<void>;
      approve: (topic: string) => Promise<void>;
    };
    let made: Made[];
    beforeEach(() => {
      made = [];
      mocks.connect.mockImplementation(() => {
        const at = made.length;
        const uri = `wc:pairing${at}@2?expiryTimestamp=${Math.floor(Date.now() / 1000) + 300}`;
        let connected!: (value: object) => void, broken!: (error: Error) => void;
        let approved!: (value: object) => void, refused!: (error: object) => void;
        const approval = new Promise((resolve, reject) => {
          approved = resolve;
          refused = reject;
        });
        made.push({
          uri,
          ready: () => act(async () => connected({ uri, approval: () => approval })),
          fail: () => act(async () => broken(new Error("Failed to publish payload"))),
          refuse: () => act(async () => refused({ code: 5000, message: "User rejected." })),
          approve: (topic) =>
            act(async () => {
              sessions.push(session(topic, `pairing${at}`));
              approved({ topic });
            }),
        });
        return new Promise((resolve, reject) => {
          connected = resolve;
          broken = reject;
        });
      });
    });
    const tap = (name: string) =>
      act(async () => {
        fireEvent.click(screen.getByRole("button", { name }));
      });
    const start = () =>
      act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /connect wallet & /i }));
      });
    async function opened() {
      const { TriggerButton } = await import("@/components/deploy/trigger-button");
      const at = (amount: string) => (
        <TriggerButton deploymentId="deployment-id" network="testnet" amount={amount} mode={mode} />
      );
      let view!: ReturnType<typeof render>;
      await act(async () => {
        view = render(at("1000000"));
      });
      await made[0]!.ready();
      await start();
      await tap("Freighter");
      open.mockClear();
      return { changeAmount: () => act(async () => view.rerender(at("2000000"))) };
    }
    async function refusedOnce() {
      const page = await opened();
      await made[0]!.refuse();
      return page;
    }
    const unanswered = "No answer from Freighter yet";
    const wait = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
    const show = (state: "hidden" | "visible") =>
      act(async () => {
        vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
        document.dispatchEvent(new Event("visibilitychange"));
      });
    const tryAgain = () => screen.getByRole("button", { name: "Try again" }) as HTMLButtonElement;

    it("keeps a dialog instead of a toast and opens the wallet again in the tap", async () => {
      await refusedOnce();
      const { toast } = await import("sonner");
      expect(toast.error).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog", { name: title }).textContent).toContain(
        "Nothing was signed",
      );
      expect(tryAgain().disabled).toBe(true);
      expect(sessionStorage.getItem("paiflow_pending_wc")).toBeNull();
      await made[1]!.ready();
      expect(open).not.toHaveBeenCalled();
      // Long after the first tap: returning from the wallet must still be recognized.
      await act(async () => vi.advanceTimersByTimeAsync(130_000));
      fireEvent.click(tryAgain());
      expect(open).toHaveBeenCalledExactlyOnceWith(
        `freighterwallet://wc-redirect/wc?uri=${encodeURIComponent(made[1]!.uri)}`,
        "_self",
        "noreferrer noopener",
      );
      const marker = JSON.parse(sessionStorage.getItem("paiflow_pending_wc")!);
      expect(marker).toMatchObject({ walletId: "freighter", pairingTopic: "pairing1" });
      expect(marker.timestamp).toBe(Date.now());
      await act(async () => {});
      await made[1]!.approve("second-topic");
      expect(mocks.fetch).toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).toBeNull();
      if (mode === "trigger") expect(mocks.request.mock.calls[0]![0].topic).toBe("second-topic");
    });

    it("offers it again after a second refusal", async () => {
      await refusedOnce();
      await made[1]!.ready();
      await tap("Try again");
      await made[1]!.refuse();
      expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
      await made[2]!.ready();
      await tap("Try again");
      expect(open.mock.calls[1]![0]).toContain(encodeURIComponent(made[2]!.uri));
    });

    it("cancels cleanly and starts again with the wallet list", async () => {
      await refusedOnce();
      await made[1]!.ready();
      await tap("Cancel");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(mocks.fetch).not.toHaveBeenCalled();
      await start();
      expect(screen.getByRole("dialog", { name: "Select Wallet" })).toBeTruthy();
    });

    it("says so when a new pairing can't be made, and prepares another on request", async () => {
      await refusedOnce();
      await made[1]!.fail();
      expect(screen.getByText(/could not reach the wallet network/i)).toBeTruthy();
      await tap("Prepare again");
      expect(open).not.toHaveBeenCalled();
      await made[2]!.ready();
      await tap("Try again");
      expect(open.mock.calls[0]![0]).toContain(encodeURIComponent(made[2]!.uri));
    });

    it("replaces a pairing that went stale instead of opening the wallet with it", async () => {
      await refusedOnce();
      await made[1]!.ready();
      // A phone can pause this page, so the refresh timer may not have run.
      vi.setSystemTime(Date.now() + 280_000);
      await tap("Try again");
      expect(open).not.toHaveBeenCalled();
      expect(screen.getByText(/connection request expired/i)).toBeTruthy();
      await made[2]!.ready();
      await tap("Try again");
      expect(open.mock.calls[0]![0]).toContain(encodeURIComponent(made[2]!.uri));
    });

    it("keeps a dialog when the wallet never answers, and never uses its late approval", async () => {
      await opened();
      await wait(60_000);
      const { toast } = await import("sonner");
      expect(toast.error).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog", { name: unanswered }).textContent).toContain(
        "Nothing was signed",
      );
      expect(sessionStorage.getItem("paiflow_pending_wc")).toBeNull();
      await made[0]!.approve("late-topic");
      expect(mocks.fetch).not.toHaveBeenCalled();
      expect(localStorage.getItem("paiflow_mobile_wallet:testnet")).toBeNull();
      await made[1]!.ready();
      fireEvent.click(tryAgain());
      expect(open.mock.calls[0]![0]).toContain(encodeURIComponent(made[1]!.uri));
      await act(async () => {});
      await made[1]!.approve("second-topic");
      expect(JSON.parse(localStorage.getItem("paiflow_mobile_wallet:testnet")!).topic).toBe(
        "second-topic",
      );
    });

    it("shows a refusal that arrived while the page was hidden", async () => {
      await opened();
      await show("hidden");
      await made[0]!.refuse();
      await show("visible");
      expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
    });

    it.each(["approval", "refusal"])(
      "lets an %s win that is still on its way after a long stay in the wallet",
      async (answer) => {
        await opened();
        await show("hidden");
        await wait(90_000);
        await show("visible");
        await wait(19_000);
        expect(screen.queryByRole("dialog", { name: unanswered })).toBeNull();
        if (answer === "refusal") {
          await made[0]!.refuse();
          expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
        } else {
          await made[0]!.approve("slow-topic");
          expect(mocks.fetch).toHaveBeenCalled();
        }
        await wait(60_000);
        expect(screen.queryByRole("dialog", { name: unanswered })).toBeNull();
      },
    );

    it("stops waiting a short while after the return, and drops a refusal after that", async () => {
      await opened();
      await show("hidden");
      await wait(90_000);
      await show("visible");
      await wait(20_000);
      expect(screen.getByRole("dialog", { name: unanswered })).toBeTruthy();
      await made[0]!.refuse();
      expect(screen.getByRole("dialog", { name: unanswered })).toBeTruthy();
      expect(made).toHaveLength(2);
    });

    it("ignores a late approval once the action was abandoned", async () => {
      const { changeAmount } = await refusedOnce();
      await made[1]!.ready();
      await tap("Try again");
      await changeAmount();
      await made[1]!.approve("late-topic");
      expect(mocks.fetch).not.toHaveBeenCalled();
      expect(mocks.request).not.toHaveBeenCalled();
      expect(localStorage.getItem("paiflow_mobile_wallet:testnet")).toBeNull();
    });

    it("goes from a refusal through Try again to the wallet, and frees an expired request (#1387)", async () => {
      const allowance = mode === "allowance";
      const key = allowance
        ? "paiflow_allowance_pending:deployment-id:testnet"
        : "paiflow_contract_call_pending:deployment-id:testnet";
      const dialogs = () =>
        screen.queryAllByRole("dialog").map((dialog) => dialog.getAttribute("aria-label"));
      let sent!: (event: object) => void;
      let sign!: (value: object) => void;
      mocks.init.mockResolvedValue({
        session: { values: sessions },
        connect: mocks.connect,
        request: mocks.request,
        on: (_name: string, listener: typeof sent) => (sent = listener),
        off: vi.fn(),
      });
      mocks.request.mockReturnValue(new Promise((resolve) => (sign = resolve)));
      let atPrepare: (string | null)[] = [];
      mocks.fetch.mockImplementation(async (url: string) => {
        const asksStatus = /status/.test(url);
        if (!asksStatus) atPrepare = dialogs();
        return {
          ok: true,
          json: async () => ({
            data: asksStatus
              ? { txHash: hash, status: allowance ? "FAILED" : "EXPIRED", expired: true }
              : {
                  xdr: "unsigned",
                  networkPassphrase: "Test SDF Network ; September 2015",
                  txHash: hash,
                  intent: "an intent",
                },
          }),
        };
      });

      await refusedOnce();
      expect(dialogs()).toEqual([title]);
      await made[1]!.ready();
      await tap("Try again");
      expect(dialogs()).toHaveLength(1);
      await made[1]!.approve("second-topic");
      // The signing prompt replaces the retry dialog; they are never on screen together.
      expect(atPrepare).toEqual(["Approve in Freighter"]);
      expect(dialogs()).toEqual(["Approve in Freighter"]);
      expect(mocks.request.mock.calls[0]![0].topic).toBe("second-topic");
      expect(screen.queryByRole("button", { name: "OPEN FREIGHTER TO SIGN" })).toBeNull();
      await act(async () =>
        sent({ topic: "second-topic", request: { params: { xdr: "unsigned" } } }),
      );
      open.mockClear();
      const dialog = within(screen.getByRole("dialog", { name: "Approve in Freighter" }));
      fireEvent.click(dialog.getByRole("button", { name: "OPEN FREIGHTER TO SIGN" }));
      expect(open.mock.calls[0]![0]).toBe("freighterwallet://wc-redirect");
      expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ phase: "signing" });

      await show("hidden");
      await wait(300_000);
      await show("visible");
      expect(localStorage.getItem(key)).toBeNull();
      expect(dialogs()).toEqual([]);
      expect(screen.getByText(/that request expired and never went through/i)).toBeTruthy();
      const pay = screen.getByRole("button", { name: /connect wallet & /i }) as HTMLButtonElement;
      expect(pay.disabled).toBe(false);
      await act(async () => sign({ signedXDR: "signed" }));
      expect(mocks.fetch.mock.calls.some(([url]) => /submit/.test(url))).toBe(false);
    });
  },
);
