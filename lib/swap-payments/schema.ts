import { z } from "zod";
import {
  ContractAddressSchema,
  StroopsSchema,
  WalletAddressSchema,
} from "@/lib/flows/field-policies";
import { TOTAL_BPS, stroopsSchema } from "@/lib/flows/primitives";

/** The most the signed minimum may sit below the router's quote, whatever the
 * deployment's own slippage setting allows. */
export const SWAP_FLOOR_CAP_BPS = 500;

const Hex32Schema = z.string().regex(/^[a-f0-9]{64}$/, "Must be 32 bytes in lowercase hex");
const AmountSchema = z.union([z.literal("0"), StroopsSchema]);
const LedgerSchema = z.number().int().positive().max(0xffff_ffff);
/** Unix seconds. 15 digits stay exact as a JavaScript number and as a Postgres bigint. */
const UnixSecondsSchema = z.string().regex(/^[1-9]\d{0,14}$/, "Must be a Unix time in seconds");
/** Graph node IDs are any non-empty string (`FlowNodeSchema`), not a `PolicyId`. */
const NodeRefSchema = z
  .object({ nodeId: z.string().min(1), contract: ContractAddressSchema })
  .strict();

/**
 * The approved swap payment (v1), stored in `WalletControlIntent.executionIntent` when a
 * protected swap transaction is prepared. Field by field:
 * docs/design/2026-12-21-verified-swap-payments.md, "The swap intent (v1)".
 *
 * It checks each field's form only. Relations between fields (minimum against floor, floor
 * against quote, expiry against quote ledger) belong to the verifier, which must read a bad
 * stored intent to refuse it under the right check name.
 */
export const SwapIntentSchema = z
  .object({
    version: z.literal(1),
    flowType: z.literal("receive_swap_pay"),
    networkPassphraseHash: Hex32Schema,
    deploymentId: z.uuid(),
    payer: WalletAddressSchema,
    trigger: NodeRefSchema,
    swapper: NodeRefSchema,
    pay: NodeRefSchema.extend({
      recipient: WalletAddressSchema,
      amountStroops: AmountSchema,
      percentageBps: z.number().int().min(0).max(TOTAL_BPS),
    }).refine((pay) => (pay.amountStroops === "0") !== (pay.percentageBps === 0), {
      message: "Pay is either a fixed amount or a percentage",
    }),
    asset: ContractAddressSchema,
    assetOut: ContractAddressSchema,
    amountStroops: StroopsSchema,
    quote: z
      .object({
        amountOutStroops: StroopsSchema,
        quoteLedger: LedgerSchema,
        requestedAt: UnixSecondsSchema,
        router: ContractAddressSchema,
      })
      .strict(),
    floor: z
      .object({
        slippageBps: z.number().int().min(0).max(SWAP_FLOOR_CAP_BPS),
        amountStroops: StroopsSchema,
      })
      .strict(),
    minOutStroops: StroopsSchema,
    expiresAtLedger: LedgerSchema,
    maxTime: UnixSecondsSchema,
    nonce: Hex32Schema,
    stateLedger: LedgerSchema,
    codeHashes: z
      .object({ trigger: Hex32Schema, swapper: Hex32Schema, payer: Hex32Schema })
      .strict(),
  })
  .strict();
export type SwapIntent = z.infer<typeof SwapIntentSchema>;

/** What the payer is shown before signing: `swapPaymentTerms()` of the stored intent.
 * docs/design/2026-12-28-quote-approval.md, "The app's prepare response". */
export const SwapPaymentTermsSchema = z.object({
  amountStroops: StroopsSchema,
  estimatedOutStroops: StroopsSchema,
  minOutStroops: StroopsSchema,
  expiresAtLedger: LedgerSchema,
  recipient: z.object({
    address: WalletAddressSchema,
    setting: z.discriminatedUnion("mode", [
      z.object({ mode: z.literal("full") }),
      z.object({
        mode: z.literal("percentage"),
        percentageBps: z
          .number()
          .int()
          .min(1)
          .max(TOTAL_BPS - 1),
      }),
      z.object({ mode: z.literal("fixed"), amountStroops: StroopsSchema }),
    ]),
    /** The least the recipient gets. A small share can round down to nothing. */
    minimumStroops: AmountSchema,
    /** Whether USDC stays in the Pay contract, where only its admin can take it out. */
    remainder: z.enum(["none", "possible", "always"]),
  }),
  contracts: z.object({
    trigger: ContractAddressSchema,
    swapper: ContractAddressSchema,
    pay: ContractAddressSchema,
    asset: ContractAddressSchema,
    assetOut: ContractAddressSchema,
  }),
});
export type SwapPaymentTerms = z.infer<typeof SwapPaymentTermsSchema>;

/** `data` of the app route's prepare response. The partner API returns the first four only. */
export const SwapPrepareResponseSchema = z.object({
  xdr: z.string().min(1),
  networkPassphrase: z.string().min(1),
  network: z.enum(["testnet", "mainnet"]),
  expiresAt: z.iso.datetime(),
  /** When the server took the request. The page counts down from it, not from its own clock. */
  serverTime: z.iso.datetime(),
  terms: SwapPaymentTermsSchema,
});
export type SwapPrepareResponse = z.infer<typeof SwapPrepareResponseSchema>;

/** Bodies of the public app routes, with the trigger page's field names. */
export const SwapPrepareRequestSchema = z
  .object({
    amount: stroopsSchema({ message: "Must be a positive whole number of stroops" }),
    userAddress: WalletAddressSchema,
  })
  .strict();
export type SwapPrepareRequest = z.infer<typeof SwapPrepareRequestSchema>;

export const SwapSubmitRequestSchema = z
  .object({ signedXdr: z.string().min(10).max(200_000) })
  .strict();
export type SwapSubmitRequest = z.infer<typeof SwapSubmitRequestSchema>;
