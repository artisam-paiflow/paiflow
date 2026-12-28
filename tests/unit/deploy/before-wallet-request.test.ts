/**
 * `beforeRequest` (#1397): a screen's last word, after every account read and in the same task as
 * the request. Only the protected swap page passes it, so without it each connection must act as it
 * always did.
 */
import { Account, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanternModule } from "@/components/deploy/lantern-module";
import { LanternWallet } from "@/components/deploy/lantern-wallet";
import { connectSelectedWallet } from "@/components/deploy/selected-wallet-connection";
import { walletConnectConnection } from "@/components/deploy/wallet-connect-connection";
import type { WalletConnectClient, WalletKit } from "@/components/deploy/wallet-kit";
import {
  signWithRecovery,
  walletNeverAsked,
  type BeforeWalletRequest,
  type SigningAttempt,
} from "@/lib/wallet-signing-recovery";

vi.mock("@/components/deploy/select-wallet", () => ({
  selectWallet: async () => ({ id: "freighter", name: "Freighter" }),
}));

const signer = Keypair.random();
const address = signer.publicKey();
const xdr = new TransactionBuilder(new Account(address, "1"), {
  fee: "100",
  networkPassphrase: Networks.TESTNET,
})
  .addOperation(Operation.manageData({ name: "test", value: "original" }))
  .setTimeout(180)
  .build()
  .toXDR();
const signed = () => {
  const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
  tx.sign(signer);
  return tx.toXDR();
};
type Options = { address: string; networkPassphrase: string; beforeRequest?: BeforeWalletRequest };
type Sign = (xdr: string, options: Options) => Promise<{ signedTxXdr: string }>;
const options: Options = { address, networkPassphrase: Networks.TESTNET };
/** Everything the wallet saw, in order. */
let log: string[];
const request = vi.fn();

const connections: Array<[string, () => Promise<Sign>, string[]]> = [
  [
    "a browser extension",
    async () => {
      const kit = {
        setWallet: () => {},
        getAddress: async () => (log.push("read"), { address }),
        getNetwork: async () => ({ networkPassphrase: Networks.TESTNET }),
        signTransaction: async (...args: unknown[]) => (
          log.push("request"),
          request(...args),
          { signedTxXdr: signed() }
        ),
      };
      const connection = await connectSelectedWallet(
        { kit, client: null, module: null, modal: null, mobile: false } as unknown as WalletKit,
        "testnet",
        new AbortController().signal,
      );
      log = [];
      return connection!.signTransaction;
    },
    ["read", "request", "read"],
  ],
  [
    "Lantern's extension",
    async () => {
      const provider = {
        isLantern: true,
        apiVersion: 1,
        isConnected: async () => ({ isConnected: true, apiVersion: 1 }),
        requestAccess: async () => ({ address }),
        getAddress: async () => (log.push("read"), { address }),
        getNetwork: async () => ({ network: "TESTNET", networkPassphrase: Networks.TESTNET }),
        signTransaction: async () => (
          log.push("request"),
          { signedTxXdr: signed(), signerAddress: address }
        ),
        on: () => {},
        off: () => {},
      };
      const browser = { lantern: provider };
      vi.stubGlobal("window", Object.assign(browser, { self: browser, top: browser }));
      const lantern = new LanternModule("testnet");
      await lantern.getAddress();
      log = [];
      return (envelope, given) => lantern.signTransaction(envelope, given);
    },
    ["read", "request", "read"],
  ],
  [
    "Lantern's own frame",
    async () => {
      const listeners = new Set<(event: MessageEvent) => void>();
      const origin = "https://android.golantern.xyz";
      const parent = {
        postMessage: (message: Record<string, string>) => {
          const answer = (data: object) =>
            listeners.forEach((fn) => fn({ data, source: parent, origin } as never));
          if (message.type === "lantern:getPublicKey") {
            log.push("read");
            return answer({ type: "lantern:publicKey", publicKey: address, network: "TESTNET" });
          }
          log.push("request");
          answer({ type: "lantern:signing", id: message.id });
          answer({ type: "lantern:xdrSigned", id: message.id, signedXdr: signed() });
        },
      };
      const wallet = new LanternWallet("testnet", {
        parent,
        location: { ancestorOrigins: [origin] },
        document: { referrer: origin },
        addEventListener: (_: string, fn: (event: MessageEvent) => void) => listeners.add(fn),
        removeEventListener: (_: string, fn: (event: MessageEvent) => void) => listeners.delete(fn),
      } as unknown as Window);
      await wallet.getAddress();
      log = [];
      return (envelope, given) => wallet.signTransaction(envelope, given);
    },
    ["read", "request", "read"],
  ],
  [
    "WalletConnect",
    async () => {
      const client = {
        session: {
          values: [
            {
              topic: "topic",
              expiry: Date.now() / 1000 + 600,
              namespaces: {
                stellar: {
                  accounts: [`stellar:testnet:${address}`],
                  methods: ["stellar_signXDR"],
                },
              },
            },
          ],
        },
        request: async () => (log.push("request"), { signedXDR: signed() }),
      } as unknown as WalletConnectClient;
      log = [];
      return walletConnectConnection(
        client,
        "testnet",
        { topic: "topic", address },
        new AbortController().signal,
      ).signTransaction;
    },
    ["request"],
  ],
];

beforeEach(() => {
  log = [];
  request.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe.each(connections)("%s", (name, connect, usualOrder) => {
  it("signs as before without the hook", async () => {
    const sign = await connect();
    expect(await sign(xdr, options)).toMatchObject({ signedTxXdr: signed() });
    expect(log).toEqual(usualOrder);
    // The wallet kit gets exactly what the screen passed, with nothing added.
    if (name === "a browser extension")
      expect(request).toHaveBeenCalledExactlyOnceWith(xdr, options);
  });
  it("runs the hook after its last account read, in the same task as the request", async () => {
    const sign = await connect();
    await sign(xdr, {
      ...options,
      beforeRequest: () => {
        log.push("hook");
        // Runs before the request only if something is awaited in between.
        queueMicrotask(() => log.push("task over"));
      },
    });
    const at = log.indexOf("request");
    expect(log.slice(0, at + 1)).toEqual([
      ...usualOrder.slice(0, usualOrder.indexOf("request")),
      "hook",
      "request",
    ]);
  });
  it("never asks the wallet when the hook refuses, and releases the record", async () => {
    const sign = await connect();
    let record: SigningAttempt | null = null;
    const released = vi.fn(() => {
      record = null;
    });
    await expect(
      signWithRecovery({
        network: "testnet",
        xdr,
        ...options,
        check: () => {},
        confirmAccount: undefined,
        save: (attempt) => {
          record = attempt;
        },
        read: () => record,
        clearRejected: released,
        sign: () =>
          sign(xdr, {
            ...options,
            beforeRequest: () => {
              throw walletNeverAsked(new Error("Too late."));
            },
          }),
      }),
    ).rejects.toThrow();
    expect(log).not.toContain("request");
    expect(released).toHaveBeenCalledTimes(1);
  });
});
