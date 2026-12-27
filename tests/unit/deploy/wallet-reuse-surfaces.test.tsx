import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ContractCallButton from "@/components/deploy/contract-call-button";
import DeployReview from "@/components/deploy/deploy-review";
import HostedPaymentForm from "@/components/deploy/hosted-payment-form";
import { readSavedWallet } from "@/components/deploy/saved-wallet";
import { TriggerButton } from "@/components/deploy/trigger-button";
import { readDeployPreparation, saveDeployPreparation } from "@/lib/deploy-preparation";
import { contractCallPendingKey } from "@/lib/contract-call-pending";
import { deployPendingKey } from "@/lib/deploy-pending";
import { extensionFixture } from "./extension-fixture";

// The real connection, picker and saved wallet; only the wallet and network are made up.
const mocks = vi.hoisted(() => ({
  kit: vi.fn(),
  poll: vi.fn(),
  toastError: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("@/components/deploy/wallet-kit", () => ({
  getWalletKit: async () => mocks.kit(),
  getCachedWalletKit: () => mocks.kit(),
}));
vi.mock("@/lib/hooks/use-poll-tx-status", () => ({ usePollTxStatus: () => mocks.poll }));
vi.mock("@/lib/wallet-tracking", () => ({ trackWalletConnection: vi.fn() }));
vi.mock("@/lib/analytics/client", () => ({ track: vi.fn() }));
vi.mock("@/lib/friendly-toast", () => ({ toastError: mocks.toastError }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), info: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/stellar/wallet-signature", () => ({
  assertWalletNetwork: vi.fn(),
  assertSignedWalletTransaction: vi.fn(),
  preparedWalletTransactionHash: () => "a".repeat(64),
  signedWalletTransactionHash: () => "a".repeat(64),
}));

const A = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const B = "GAUF2ILE2UGAAFJZBUSICBTRMOL5TDGBZRXHYO4O5P5RMAPJ24YCV2XQ";
const TESTNET = "Test SDF Network ; September 2015";
const FLOW = "11111111-1111-4111-8111-111111111111";
const DEPLOYMENT = "22222222-2222-4222-8222-222222222222";
const HASH = "a".repeat(64);

function phoneKit() {
  const sessions: object[] = [];
  const client = {
    session: { values: sessions },
    connect: vi.fn(async () => ({
      uri: `wc:pairing@2?symKey=k&expiryTimestamp=${Math.floor(Date.now() / 1000) + 300}`,
      approval: async () => {
        const session = {
          topic: `topic-${sessions.length + 1}`,
          expiry: Date.now() / 1000 + 3600,
          namespaces: {
            stellar: { accounts: [`stellar:testnet:${A}`], methods: ["stellar_signXDR"] },
          },
        };
        // Approve only after the user has picked a wallet.
        await vi.waitFor(() => expect(window.open).toHaveBeenCalled());
        sessions.push(session);
        return session;
      },
    })),
    disconnect: vi.fn(async () => {}),
    request: vi.fn(async () => ({ signedXDR: "signed" })),
  };
  const modal = { subscribeModal: () => () => {}, openModal: vi.fn(), closeModal: vi.fn() };
  return { kit: {}, client, modal, module: {}, mobile: true };
}
function extensionKit(address: () => string) {
  const kit = {
    openModal: vi.fn(
      async (options: { onWalletSelected: (wallet: { id: string; name: string }) => void }) =>
        options.onWalletSelected({ id: "freighter", name: "Freighter" }),
    ),
    setWallet: vi.fn(),
    getAddress: vi.fn(async () => ({ address: address() })),
    getNetwork: vi.fn(async () => ({ networkPassphrase: TESTNET })),
    signTransaction: vi.fn(async (_xdr: string, _options: { address: string }) => ({
      signedTxXdr: "signed",
    })),
  };
  return { kit, client: null, modal: null, module: null, mobile: false };
}
const prepare = vi.fn(async (_address: string) => ({
  xdr: "unsigned",
  networkPassphrase: TESTNET,
}));
const control = () => (
  <ContractCallButton
    deploymentId={DEPLOYMENT}
    network="testnet"
    actionKey="charge"
    label="CHARGE NOW"
    busyLabel="CHARGING…"
    prepare={prepare}
    submit={async () => ({ txHash: HASH })}
  />
);
const tap = async (name: RegExp | string) => {
  const button = await screen.findByRole("button", { name });
  await act(async () => {
    fireEvent.click(button);
  });
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.stubGlobal("navigator", {
    userAgent: "Android",
    locks: {
      request: async (_key: string, _options: unknown, action: (lock: object) => Promise<void>) =>
        action({}),
    },
  });
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal("fetch", mocks.fetch);
  vi.spyOn(window, "open").mockReturnValue(null);
  mocks.poll.mockResolvedValue({ status: "SUCCESS" });
  mocks.fetch.mockImplementation(async (url: string) =>
    url.endsWith("/prepare")
      ? {
          ok: true,
          json: async () => ({
            data: { deploymentId: DEPLOYMENT, xdr: "unsigned", networkPassphrase: TESTNET },
          }),
        }
      : url.endsWith("/trigger")
        ? {
            ok: true,
            json: async () => ({ data: { xdr: "unsigned", networkPassphrase: TESTNET } }),
          }
        : { ok: false, status: 500, json: async () => ({ error: { message: "stop here" } }) },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("one wallet connection across signing screens", () => {
  it("connects on a control, then signs a deploy and a payment without connecting again", async () => {
    const shared = phoneKit();
    mocks.kit.mockReturnValue(shared);
    const first = render(control());
    await tap(/charge now/i);
    await tap("Freighter");
    await waitFor(() => expect(shared.client.request).toHaveBeenCalledTimes(1));
    expect(readSavedWallet("testnet")).toEqual({
      topic: "topic-1",
      walletId: "freighter",
      address: A,
    });
    await waitFor(() => expect(mocks.poll).toHaveBeenCalled());

    await tap(/charge now/i);
    await waitFor(() => expect(shared.client.request).toHaveBeenCalledTimes(2));
    first.unmount();

    const deploy = render(<DeployReview flowId={FLOW} network="testnet" />);
    expect(deploy.container.textContent).toContain("Sign with Freighter GBBD47…FLA5");
    await tap(/deploy to testnet/i);
    await waitFor(() => expect(shared.client.request).toHaveBeenCalledTimes(3));
    deploy.unmount();

    render(<TriggerButton deploymentId="payment-link" network="testnet" amount="1000000" />);
    await tap(/connect wallet & trigger/i);
    await tap(/send with GBBD47…FLA5/i);
    await waitFor(() => expect(shared.client.request).toHaveBeenCalledTimes(4));

    for (const [request] of shared.client.request.mock.calls as unknown as [{ topic: string }][])
      expect(request.topic).toBe("topic-1");
    expect(shared.client.connect).toHaveBeenCalledOnce();
  });

  it("uses the same connection on the hosted payment form after its Connect button", async () => {
    const shared = phoneKit();
    mocks.kit.mockReturnValue(shared);
    const first = render(control());
    await tap(/charge now/i);
    await tap("Freighter");
    await waitFor(() => expect(mocks.poll).toHaveBeenCalled());
    first.unmount();
    const { hostedState, deploymentId } = await import("../hosted-execution/fixtures");
    mocks.fetch.mockImplementation(async () => Response.json({ data: hostedState }));
    render(
      <HostedPaymentForm deploymentId={deploymentId} flowName="Pay" network="testnet" enabled />,
    );
    await tap("Connect wallet");
    expect(await screen.findByText(`Payer: ${A}`)).toBeTruthy();
    expect(shared.client.connect).toHaveBeenCalledOnce();
    // Forgetting it here also drops the connection this form was holding.
    await tap("Use another wallet");
    expect(screen.queryByText(`Payer: ${A}`)).toBeNull();
    expect(screen.getByRole("button", { name: "Connect wallet" })).toBeTruthy();
    expect(shared.client.disconnect).not.toHaveBeenCalled();
  });

  it.each(["control", "deploy", "payment"])(
    "records nothing on a %s when the connection ends while it is prepared",
    async (screenName) => {
      vi.stubGlobal("matchMedia", () => ({ matches: false }));
      vi.stubGlobal("navigator", { ...navigator, userAgent: "Desktop" });
      const f = extensionFixture("lantern", A, async () => ({ signedTxXdr: "signed" }));
      mocks.kit.mockReturnValue(f.shared);
      const answer = mocks.fetch.getMockImplementation()!;
      mocks.fetch.mockImplementation(async (url: string) => {
        f.extension.generation++;
        return answer(url);
      });
      prepare.mockImplementationOnce(async () => {
        f.extension.generation++;
        return { xdr: "unsigned", networkPassphrase: TESTNET };
      });
      if (screenName === "control") render(control());
      else if (screenName === "deploy") render(<DeployReview flowId={FLOW} network="testnet" />);
      else render(<TriggerButton deploymentId={DEPLOYMENT} network="testnet" amount="1000000" />);
      await tap(/charge now|deploy to testnet|connect wallet & trigger/i);
      await waitFor(() => expect(mocks.toastError).toHaveBeenCalled());
      expect(String(mocks.toastError.mock.calls[0]![0])).toMatch(/Connect again to continue/);
      expect(f.signTransaction).not.toHaveBeenCalled();
      expect(localStorage.getItem(contractCallPendingKey(DEPLOYMENT, "testnet"))).toBeNull();
      expect(localStorage.getItem(deployPendingKey(FLOW, "testnet"))).toBeNull();
      if (screenName === "deploy")
        expect(
          readDeployPreparation(`${deployPendingKey(FLOW, "testnet")}:preparation`)?.state,
        ).toBe("ready");
    },
  );

  it("chooses a wallet again after Use another wallet", async () => {
    const shared = phoneKit();
    mocks.kit.mockReturnValue(shared);
    localStorage.setItem(
      "paiflow_mobile_wallet:testnet",
      JSON.stringify({ topic: "topic-0", walletId: "lobstr", address: A }),
    );
    render(<DeployReview flowId={FLOW} network="testnet" />);
    await tap("Use another wallet");
    expect(readSavedWallet("testnet")).toBeNull();
    await tap(/deploy to testnet/i);
    expect(await screen.findByRole("dialog", { name: "Select Wallet" })).toBeTruthy();
    expect(shared.client.request).not.toHaveBeenCalled();
  });

  it("signs with an extension's new account only after the user agrees", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    let account = A;
    const shared = extensionKit(() => account);
    mocks.kit.mockReturnValue(shared);
    render(control());
    await tap(/charge now/i);
    await waitFor(() => expect(shared.kit.signTransaction).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.poll).toHaveBeenCalledTimes(1));
    await tap(/charge now/i);
    await waitFor(() => expect(mocks.poll).toHaveBeenCalledTimes(2));
    expect(shared.kit.openModal).toHaveBeenCalledOnce();

    account = B;
    await tap(/charge now/i);
    const dialog = within(await screen.findByRole("dialog", { name: /account changed/i }));
    expect(prepare).toHaveBeenCalledTimes(2);
    await act(async () => {
      fireEvent.click(dialog.getByRole("button", { name: /continue with/i }));
    });
    await waitFor(() => expect(shared.kit.signTransaction).toHaveBeenCalledTimes(3));
    expect(prepare).toHaveBeenLastCalledWith(B);
    expect(shared.kit.openModal).toHaveBeenCalledOnce();
  });

  it.each(["phone", "extension"])(
    "refuses to resume a deployment with another account from a saved %s",
    async (kind) => {
      const shared = kind === "phone" ? phoneKit() : extensionKit(() => A);
      mocks.kit.mockReturnValue(shared);
      const saved = { walletId: "freighter", address: A };
      if (kind === "phone") {
        shared.client!.session.values.push({
          topic: "topic-1",
          expiry: Date.now() / 1000 + 3600,
          namespaces: {
            stellar: { accounts: [`stellar:testnet:${A}`], methods: ["stellar_signXDR"] },
          },
        });
        Object.assign(saved, { topic: "topic-1" });
      }
      localStorage.setItem("paiflow_mobile_wallet:testnet", JSON.stringify(saved));
      saveDeployPreparation(`${deployPendingKey(FLOW, "testnet")}:preparation`, {
        deploymentId: DEPLOYMENT,
        txHash: HASH,
        address: B,
      });
      mocks.fetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          data: {
            id: DEPLOYMENT,
            flowId: FLOW,
            network: "testnet",
            serviceState: "ACTIVE",
            status: "PENDING_SIGNATURE",
            sourceAccount: B,
            deployTxHash: null,
            preparedRecovery: {
              status: "RESUMABLE",
              unsignedXdr: "unsigned-envelope",
              txHash: HASH,
              sourceAccount: B,
              network: "testnet",
              networkPassphrase: TESTNET,
            },
          },
        }),
      });
      render(<DeployReview flowId={FLOW} network="testnet" />);
      await tap("RESUME DEPLOYMENT");
      await waitFor(() => expect(mocks.toastError).toHaveBeenCalled());
      expect(String(mocks.toastError.mock.calls[0]![0])).toMatch(
        /Only the account that started this can finish it: GAUF2I…V2XQ/,
      );
      expect(screen.queryByRole("dialog")).toBeNull();
      if (shared.client) expect(shared.client.request).not.toHaveBeenCalled();
      else expect(shared.kit.signTransaction).not.toHaveBeenCalled();
      // Still resumable with the right wallet.
      expect(screen.getByRole("button", { name: "RESUME DEPLOYMENT" })).toBeTruthy();
    },
  );
});
