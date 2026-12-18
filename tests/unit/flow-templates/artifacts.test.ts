import { createHash } from "node:crypto";
import type { Prisma, TemplateKind } from "@prisma/client";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import {
  contentHash,
  pinTemplateArtifacts,
  assertPinnedTemplateArtifacts,
} from "@/lib/flow-templates/artifacts";
import { FlowGraphSchema } from "@/lib/flows/schema";
import {
  ADDITIONAL_MUTATION_V1_WASM_HASHES,
  EXECUTION_V1_WASM_HASHES,
  MUTATION_V1_WASM_HASHES,
} from "@/lib/stellar/execution-artifacts";
const A = Keypair.random().publicKey();
const factory = StrKey.encodeContract(Buffer.alloc(32, 1));
const graph = () =>
  FlowGraphSchema.parse({
    nodes: [
      { id: "t", type: "on_receive", config: { asset: { kind: "native" } } },
      {
        id: "p",
        type: "pay",
        config: {
          asset: { kind: "native" },
          recipient: A,
          mode: "fixed",
          fullAmount: false,
          amountStroops: "100",
        },
      },
    ],
    edges: [{ id: "e", source: "t", target: "p" }],
  });
function registry(policy = false) {
  const factoryDeployment = {
    findUnique: vi.fn().mockResolvedValue({ address: factory, wasmHash: "c".repeat(64) }),
  };
  const rows = ["DEPOSIT_TRIGGER", "PAYER"].map((kind) => ({
    kind: kind as TemplateKind,
    wasmHash: policy
      ? EXECUTION_V1_WASM_HASHES[kind as "DEPOSIT_TRIGGER" | "PAYER"]
      : "a".repeat(64),
    abiJson: { functions: ["constructor"] },
  }));
  const contractTemplate = { findMany: vi.fn().mockResolvedValue(rows) };
  return {
    rows,
    factoryDeployment,
    contractTemplate,
    tx: { factoryDeployment, contractTemplate } as unknown as Prisma.TransactionClient,
  };
}
describe("template artifact evidence", () => {
  it("uses canonical deterministic digests for nested values while retaining array order", () => {
    expect(contentHash({ x: 1 })).toBe(createHash("sha256").update('{"x":1}').digest("hex"));
    expect(contentHash({ b: { z: 3, a: 4 }, a: [2, 1] })).toBe(
      contentHash({ a: [2, 1], b: { a: 4, z: 3 } }),
    );
    expect(contentHash([1, 2])).not.toBe(contentHash([2, 1]));
    expect(contentHash({ a: 1 })).not.toBe(contentHash({ a: "1" }));
  });
  it("pins actual compiled nodes and exact registry ABI digests", async () => {
    const r = registry();
    const pins = await pinTemplateArtifacts(graph(), "testnet", r.tx);
    expect(pins.factoryAddress).toBe(factory);
    expect(pins.factoryWasmHash).toBe("c".repeat(64));
    expect(pins.nodes).toEqual([
      {
        nodeId: "t",
        templateKind: "DEPOSIT_TRIGGER",
        wasmHash: "a".repeat(64),
        abiHash: contentHash(r.rows[0]!.abiJson),
        policyVersion: 0,
      },
      {
        nodeId: "p",
        templateKind: "PAYER",
        wasmHash: "a".repeat(64),
        abiHash: contentHash(r.rows[1]!.abiJson),
        policyVersion: 0,
      },
    ]);
    expect(await assertPinnedTemplateArtifacts(graph(), "testnet", pins, r.tx)).toEqual(pins);
  });
  it("refuses another environment, missing registry evidence, unknown policy WASMs and cutovers", async () => {
    const r = registry();
    await expect(pinTemplateArtifacts(graph(), "mainnet", r.tx)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    const pins = await pinTemplateArtifacts(graph(), "testnet", r.tx);
    r.contractTemplate.findMany.mockResolvedValueOnce(r.rows.slice(0, 1));
    await expect(pinTemplateArtifacts(graph(), "testnet", r.tx)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    r.factoryDeployment.findUnique.mockResolvedValueOnce({ address: factory, wasmHash: null });
    await expect(pinTemplateArtifacts(graph(), "testnet", r.tx)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    r.contractTemplate.findMany.mockResolvedValueOnce(
      r.rows.map((row) => ({ ...row, abiJson: { updated: true } })),
    );
    await expect(
      assertPinnedTemplateArtifacts(graph(), "testnet", pins, r.tx),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    const g = graph();
    g.fieldPolicies = {
      version: 1,
      nodes: [{ nodeId: "p", kind: "pay", recipient: "constant", payoutValue: "constant" }],
    };
    await expect(pinTemplateArtifacts(g, "testnet", r.tx)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    const reviewed = registry(true);
    expect(
      (await pinTemplateArtifacts(g, "testnet", reviewed.tx)).nodes.every(
        (node) => node.policyVersion === 1,
      ),
    ).toBe(true);
  });
  it("pins scheduled standard implementation kinds rather than visual trigger IDs", async () => {
    const g = graph();
    g.nodes[0] = FlowGraphSchema.parse({
      nodes: [
        {
          id: "t",
          type: "on_schedule",
          config: {
            intervalAmount: 1,
            intervalUnit: "day",
            startsAt: "2035-01-01T00:00:00Z",
            occurrences: 2,
          },
        },
      ],
      edges: [],
    }).nodes[0]!;
    const r = registry();
    r.contractTemplate.findMany.mockResolvedValue([
      { kind: "STREAMER", wasmHash: "d".repeat(64), abiJson: {} },
    ]);
    const pins = await pinTemplateArtifacts(g, "testnet", r.tx);
    expect(pins.nodes).toEqual([
      {
        nodeId: "p",
        templateKind: "STREAMER",
        wasmHash: "d".repeat(64),
        abiHash: contentHash({}),
        policyVersion: 0,
      },
    ]);
  });
});

it("requires new guarded artifacts throughout a mutable template before publishing or preparing", async () => {
  const value = graph();
  value.fieldPolicies = {
    version: 1,
    nodes: [{ kind: "pay", nodeId: "p", recipient: "mutable", payoutValue: "constant" }],
  };
  const old = registry(true);
  await expect(pinTemplateArtifacts(value, "testnet", old.tx)).rejects.toMatchObject({
    code: "CONFLICT",
  });
  const current = registry(true);
  current.rows.forEach((row) => {
    row.wasmHash = MUTATION_V1_WASM_HASHES[row.kind as "DEPOSIT_TRIGGER" | "PAYER"];
  });
  const pins = await pinTemplateArtifacts(value, "testnet", current.tx);
  expect(
    pins.nodes.every((node) =>
      Object.values(MUTATION_V1_WASM_HASHES).some((hash) => hash === node.wasmHash),
    ),
  ).toBe(true);
  await expect(assertPinnedTemplateArtifacts(value, "testnet", pins, old.tx)).rejects.toMatchObject(
    { code: "CONFLICT" },
  );
});

it("publishes a mutable template whose trigger is the D1 protected-swap build (#1280)", async () => {
  const value = graph();
  value.fieldPolicies = {
    version: 1,
    nodes: [{ kind: "pay", nodeId: "p", recipient: "mutable", payoutValue: "constant" }],
  };
  const d1 = ADDITIONAL_MUTATION_V1_WASM_HASHES.DEPOSIT_TRIGGER[0]!;
  const withTrigger = (hash: string) => {
    const r = registry(true);
    r.rows.forEach((row) => {
      row.wasmHash = row.kind === "DEPOSIT_TRIGGER" ? hash : MUTATION_V1_WASM_HASHES.PAYER;
    });
    return r;
  };
  const pins = await pinTemplateArtifacts(value, "testnet", withTrigger(d1).tx);
  expect(pins.nodes.find((node) => node.templateKind === "DEPOSIT_TRIGGER")?.wasmHash).toBe(d1);
  await expect(
    assertPinnedTemplateArtifacts(value, "testnet", pins, withTrigger(d1).tx),
  ).resolves.not.toThrow();
  await expect(
    pinTemplateArtifacts(value, "testnet", withTrigger("e".repeat(64)).tx),
  ).rejects.toMatchObject({ code: "CONFLICT" });
});

// #1307: replaced builds stay registered (retained, `active` NULL) alongside the active one.
describe("pins with builds retained alongside the active one", () => {
  type Row = {
    kind: TemplateKind;
    wasmHash: string;
    abiJson: unknown;
    active: boolean | null;
  };
  type Where = {
    kind: { in: TemplateKind[] };
    active?: boolean;
    OR?: [{ active: boolean }, { wasmHash: { in: string[] } }];
  };
  /** A registry whose findMany applies the query's filters, as Postgres would. */
  function filtering(rows: Row[]) {
    const factoryDeployment = {
      findUnique: vi.fn().mockResolvedValue({ address: factory, wasmHash: "c".repeat(64) }),
    };
    const contractTemplate = {
      findMany: vi.fn(async ({ where }: { where: Where }) =>
        rows.filter(
          (row) =>
            where.kind.in.includes(row.kind) &&
            (where.active === undefined || row.active === where.active) &&
            (where.OR === undefined ||
              row.active === where.OR[0].active ||
              where.OR[1].wasmHash.in.includes(row.wasmHash)),
        ),
      ),
    };
    return {
      contractTemplate,
      tx: { factoryDeployment, contractTemplate } as unknown as Prisma.TransactionClient,
    };
  }
  const OLD = "b".repeat(64);
  const NEW = "e".repeat(64);
  const PAYER = "a".repeat(64);
  const oldAbi = { specEntriesXdr: ["old-trigger"] };
  const newAbi = { specEntriesXdr: ["new-trigger"] };
  const payer: Row = { kind: "PAYER", wasmHash: PAYER, abiJson: {}, active: true };
  const beforeSwitch = () =>
    filtering([{ kind: "DEPOSIT_TRIGGER", wasmHash: OLD, abiJson: oldAbi, active: true }, payer]);
  const afterSwitch = (retained: Row[] = []) =>
    filtering([
      { kind: "DEPOSIT_TRIGGER", wasmHash: NEW, abiJson: newAbi, active: true },
      ...retained,
      payer,
    ]);
  const retainedOld: Row = {
    kind: "DEPOSIT_TRIGGER",
    wasmHash: OLD,
    abiJson: oldAbi,
    active: null,
  };

  it("publication pins only the active build, never a retained one", async () => {
    const r = afterSwitch([retainedOld]);
    const pins = await pinTemplateArtifacts(graph(), "testnet", r.tx);
    expect(pins.nodes.map((node) => [node.templateKind, node.wasmHash, node.abiHash])).toEqual([
      ["DEPOSIT_TRIGGER", NEW, contentHash(newAbi)],
      ["PAYER", PAYER, contentHash({})],
    ]);
    expect(r.contractTemplate.findMany).toHaveBeenCalledWith({
      where: { network: "testnet", kind: { in: ["DEPOSIT_TRIGGER", "PAYER"] }, active: true },
    });
  });

  it("a version pinned to a replaced build still passes while the build is retained", async () => {
    const pins = await pinTemplateArtifacts(graph(), "testnet", beforeSwitch().tx);
    expect(pins.nodes[0]!.wasmHash).toBe(OLD);
    await expect(
      assertPinnedTemplateArtifacts(graph(), "testnet", pins, afterSwitch([retainedOld]).tx),
    ).resolves.toEqual(pins);
    // The current build's pins keep passing too.
    const current = await pinTemplateArtifacts(graph(), "testnet", afterSwitch([retainedOld]).tx);
    await expect(
      assertPinnedTemplateArtifacts(graph(), "testnet", current, afterSwitch([retainedOld]).tx),
    ).resolves.toEqual(current);
  });

  it("a pin to a build that is not registered fails closed", async () => {
    const pins = await pinTemplateArtifacts(graph(), "testnet", beforeSwitch().tx);
    await expect(
      assertPinnedTemplateArtifacts(graph(), "testnet", pins, afterSwitch().tx),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    // Another retained build of the kind does not stand in for it.
    const other: Row = { ...retainedOld, wasmHash: "f".repeat(64) };
    await expect(
      assertPinnedTemplateArtifacts(graph(), "testnet", pins, afterSwitch([other]).tx),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("a retained build registered with another ABI digest fails closed", async () => {
    const pins = await pinTemplateArtifacts(graph(), "testnet", beforeSwitch().tx);
    for (const abiJson of [{}, { specEntriesXdr: ["old-trigger", "extra"] }])
      await expect(
        assertPinnedTemplateArtifacts(
          graph(),
          "testnet",
          pins,
          afterSwitch([{ ...retainedOld, abiJson }]).tx,
        ),
      ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("a node cannot borrow another kind's retained build", async () => {
    const pins = await pinTemplateArtifacts(graph(), "testnet", afterSwitch([retainedOld]).tx);
    const forged = structuredClone(pins);
    forged.nodes[1] = { ...forged.nodes[1]!, wasmHash: OLD, abiHash: contentHash(oldAbi) };
    await expect(
      assertPinnedTemplateArtifacts(graph(), "testnet", forged, afterSwitch([retainedOld]).tx),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("policy checks still apply to a retained build", async () => {
    const value = graph();
    value.fieldPolicies = {
      version: 1,
      nodes: [{ nodeId: "p", kind: "pay", recipient: "constant", payoutValue: "constant" }],
    };
    const payerV1: Row = {
      kind: "PAYER",
      wasmHash: EXECUTION_V1_WASM_HASHES.PAYER,
      abiJson: {},
      active: true,
    };
    const triggerRow = (wasmHash: string, active: boolean | null): Row => ({
      kind: "DEPOSIT_TRIGGER",
      wasmHash,
      abiJson: oldAbi,
      active,
    });
    // A reviewed trigger (the pre-D1 build) pinned, then replaced and retained.
    const reviewed = MUTATION_V1_WASM_HASHES.DEPOSIT_TRIGGER;
    const d1 = ADDITIONAL_MUTATION_V1_WASM_HASHES.DEPOSIT_TRIGGER[0]!;
    const pins = await pinTemplateArtifacts(
      value,
      "testnet",
      filtering([triggerRow(reviewed, true), payerV1]).tx,
    );
    expect(pins.nodes.every((node) => node.policyVersion === 1)).toBe(true);
    await expect(
      assertPinnedTemplateArtifacts(
        value,
        "testnet",
        pins,
        filtering([triggerRow(d1, true), triggerRow(reviewed, null), payerV1]).tx,
      ),
    ).resolves.toEqual(pins);
    // A retained build the app does not trust for policies is refused, even
    // when its hash and ABI digest match the pin exactly.
    const unreviewed = "f".repeat(64);
    const forged = structuredClone(pins);
    forged.nodes[0] = { ...forged.nodes[0]!, wasmHash: unreviewed };
    await expect(
      assertPinnedTemplateArtifacts(
        value,
        "testnet",
        forged,
        filtering([triggerRow(d1, true), triggerRow(unreviewed, null), payerV1]).tx,
      ),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: "Configured artifacts do not enforce this template's policies",
    });
  });
});
