import { describe, it, expect } from "vitest";
import {
  Account,
  Address,
  Asset,
  BASE_FEE,
  Keypair,
  nativeToScVal,
  Operation,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { detectAllowanceFromEnvelope } from "@/lib/stellar/events";

const PASSPHRASE = "Test SDF Network ; September 2015";

function invokeOp(source: Keypair, spender: string, functionName = "approve") {
  const tokenId = Buffer.alloc(32);
  tokenId[0] = 1;
  const hostFunction = xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: xdr.ScAddress.scAddressTypeContract(tokenId as unknown as xdr.Hash),
      functionName,
      args: [
        new Address(source.publicKey()).toScVal(),
        new Address(spender).toScVal(),
        nativeToScVal(1_000_000n, { type: "i128" }),
        nativeToScVal(123_456, { type: "u32" }),
      ],
    }),
  );
  return Operation.invokeHostFunction({ func: hostFunction });
}

function buildTx(source: Keypair, ops: xdr.Operation[]) {
  const builder = new TransactionBuilder(new Account(source.publicKey(), "123456"), {
    fee: BASE_FEE,
    networkPassphrase: PASSPHRASE,
  });
  for (const op of ops) builder.addOperation(op);
  return builder.setTimeout(30).build();
}

describe("detectAllowanceFromEnvelope", () => {
  it("detects a token approve invocation", () => {
    const source = Keypair.random();
    const spender = Keypair.random().publicKey();
    const result = detectAllowanceFromEnvelope(
      buildTx(source, [invokeOp(source, spender)]).toXDR(),
    );
    expect(result).not.toBeNull();
    expect(result!.from).toBe(source.publicKey());
    expect(result!.spender).toBe(spender);
    expect(result!.amount).toBe("1000000");
  });

  it("unwraps a fee-bump transaction to its inner approve", () => {
    const source = Keypair.random();
    const feeSource = Keypair.random();
    const spender = Keypair.random().publicKey();
    const inner = buildTx(source, [invokeOp(source, spender)]);
    inner.sign(source);
    const feeBump = TransactionBuilder.buildFeeBumpTransaction(
      feeSource,
      "1000",
      inner,
      PASSPHRASE,
    );
    const result = detectAllowanceFromEnvelope(feeBump.toXDR());
    expect(result).not.toBeNull();
    expect(result!.from).toBe(source.publicKey());
    expect(result!.spender).toBe(spender);
    expect(result!.amount).toBe("1000000");
  });

  it("skips non-invoke operations", () => {
    const source = Keypair.random();
    const payment = Operation.payment({
      destination: Keypair.random().publicKey(),
      asset: Asset.native(),
      amount: "1",
    });
    expect(detectAllowanceFromEnvelope(buildTx(source, [payment]).toXDR())).toBeNull();
  });

  it("ignores contract calls other than approve", () => {
    const source = Keypair.random();
    const op = invokeOp(source, Keypair.random().publicKey(), "transfer");
    expect(detectAllowanceFromEnvelope(buildTx(source, [op]).toXDR())).toBeNull();
  });

  it("returns null for undecodable XDR", () => {
    expect(detectAllowanceFromEnvelope("not-xdr")).toBeNull();
  });
});
