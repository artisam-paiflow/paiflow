import { vi } from "vitest";
import type * as Connection from "@/components/deploy/selected-wallet-connection";
import type { WalletKit } from "@/components/deploy/wallet-kit";

/**
 * The real connection code over a made-up browser extension, for screens whose tests replace
 * `connectSelectedWallet`. Lantern's grant moves on every connection, as its own module does.
 */
export function extensionFixture(
  walletId: "freighter" | "lantern",
  address: string,
  sign: (xdr: string) => Promise<{ signedTxXdr: string }>,
) {
  const extension = { address, generation: 1 };
  const signTransaction = vi.fn(sign);
  const shared = {
    kit: {
      openModal: async (options: { onWalletSelected: (wallet: object) => void }) =>
        options.onWalletSelected({ id: walletId, name: walletId }),
      setWallet: () => {},
      getAddress: async (options?: { skipRequestAccess?: boolean }) => {
        if (!options?.skipRequestAccess) extension.generation++;
        return { address: extension.address };
      },
      getNetwork: async () => ({ networkPassphrase: "Test SDF Network ; September 2015" }),
      signTransaction,
    },
    client: null,
    module: null,
    modal: null,
    mobile: false,
    lantern: {
      get connectionGeneration() {
        return extension.generation;
      },
      assertConnectionGeneration: (expected: number) => {
        if (expected !== extension.generation) throw new Error("Lantern grant changed");
      },
    },
  } as unknown as WalletKit;
  const connect: typeof Connection.connectSelectedWallet = async (_kit, network, signal, options) =>
    (
      await vi.importActual<typeof Connection>("@/components/deploy/selected-wallet-connection")
    ).connectSelectedWallet(shared, network, signal, options);
  return { extension, shared, connect, signTransaction };
}
