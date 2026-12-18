// #1307: the registry keeps replaced builds registered alongside the active one.
// Real PostgreSQL (scratch clone), so the migration's constraints are exercised.
import { Prisma, type PrismaClient, TemplateKind } from "@prisma/client";
import { xdr } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CONDITIONAL_V2_WASM_HASHES } from "@/lib/stellar/conditional-artifacts";
import { scratchDatabase } from "@/tests/helpers/scratch-database";

const holder = vi.hoisted(() => ({ client: null as unknown as PrismaClient }));
// setWasmHash and the readers use the module's `db`; point it at the scratch clone.
vi.mock("@/lib/prisma", () => ({
  db: new Proxy(
    {},
    {
      get(_target, key) {
        const value = Reflect.get(holder.client, key);
        return typeof value === "function" ? value.bind(holder.client) : value;
      },
    },
  ),
}));
import {
  type RetainedBuild,
  getWasmHashFromDb,
  getWasmHashesFromDb,
  retainWasmHashes,
  setWasmHash,
  switchWasmHashes,
} from "@/lib/stellar/template-db";

const NETWORK = "testnet";
const OLD_TRIGGER = "1".repeat(64);
const OLD_SWAPPER = "2".repeat(64);
const NEW_TRIGGER = "3".repeat(64);
const NEW_SWAPPER = "4".repeat(64);
const PAYER = "5".repeat(64);

function abiWith(...functions: string[]) {
  return {
    specEntriesXdr: functions.map((name) =>
      xdr.ScSpecEntry.scSpecEntryFunctionV0(
        new xdr.ScSpecFunctionV0({ doc: "", name, inputs: [], outputs: [] }),
      ).toXDR("base64"),
    ),
  };
}
const OLD_TRIGGER_ABI = abiWith("deposit", "execute_v1");
const OLD_SWAPPER_ABI = abiWith("execute_step");

function retained(over: Partial<Record<"trigger" | "swapper", Partial<RetainedBuild>>> = {}) {
  return [
    {
      kind: TemplateKind.DEPOSIT_TRIGGER,
      wasmHash: OLD_TRIGGER,
      abiJson: OLD_TRIGGER_ABI,
      ...over.trigger,
    },
    {
      kind: TemplateKind.SWAPPER,
      wasmHash: OLD_SWAPPER,
      abiJson: OLD_SWAPPER_ABI,
      ...over.swapper,
    },
  ];
}

const scratch = scratchDatabase();
let client: PrismaClient;

beforeAll(async () => {
  client = await scratch.start();
  holder.client = client;
});
afterAll(async () => {
  await scratch.stop();
});
beforeEach(async () => {
  await client.contractTemplate.deleteMany();
  // The state after D1's switch: the new builds are the active rows.
  await client.contractTemplate.createMany({
    data: [
      {
        kind: TemplateKind.DEPOSIT_TRIGGER,
        network: NETWORK,
        wasmHash: NEW_TRIGGER,
        abiJson: abiWith("deposit", "execute_swap_v1"),
      },
      {
        kind: TemplateKind.SWAPPER,
        network: NETWORK,
        wasmHash: NEW_SWAPPER,
        abiJson: abiWith("execute_step", "execute_step_protected"),
      },
      { kind: TemplateKind.PAYER, network: NETWORK, wasmHash: PAYER, abiJson: OLD_SWAPPER_ABI },
    ],
  });
});

async function registry() {
  return client.contractTemplate.findMany({
    where: { network: NETWORK },
    orderBy: [{ kind: "asc" }, { wasmHash: "asc" }],
    select: { kind: true, wasmHash: true, active: true, abiJson: true },
  });
}

const untouched = {
  $transaction: (() => {
    throw new Error("database touched");
  }) as unknown as PrismaClient["$transaction"],
};

describe("registry constraints (migration 20261218090000)", () => {
  it("existing rows became active", async () => {
    expect((await registry()).every((row) => row.active === true)).toBe(true);
  });

  it("refuses a second active row for a kind and network", async () => {
    await expect(
      client.contractTemplate.create({
        data: {
          kind: TemplateKind.DEPOSIT_TRIGGER,
          network: NETWORK,
          wasmHash: OLD_TRIGGER,
          abiJson: {},
          active: true,
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
    // Defaulted `active` is TRUE too, so an unqualified create is refused alike.
    await expect(
      client.contractTemplate.create({
        data: { kind: TemplateKind.SWAPPER, network: NETWORK, wasmHash: OLD_SWAPPER, abiJson: {} },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("refuses active = false, which would occupy a second slot", async () => {
    await expect(
      client.contractTemplate.create({
        data: {
          kind: TemplateKind.DEPOSIT_TRIGGER,
          network: NETWORK,
          wasmHash: OLD_TRIGGER,
          abiJson: {},
          active: false,
        },
      }),
    ).rejects.toThrow(/ContractTemplate_active_check|check constraint/i);
    await expect(
      client.contractTemplate.updateMany({
        where: { kind: TemplateKind.PAYER },
        data: { active: false },
      }),
    ).rejects.toThrow(/ContractTemplate_active_check|check constraint/i);
  });

  it("allows several retained rows of a kind, and the same kind on another network", async () => {
    await client.contractTemplate.createMany({
      data: [OLD_TRIGGER, "6".repeat(64)].map((wasmHash) => ({
        kind: TemplateKind.DEPOSIT_TRIGGER,
        network: NETWORK,
        wasmHash,
        abiJson: {},
        active: null,
      })),
    });
    await client.contractTemplate.create({
      data: {
        kind: TemplateKind.DEPOSIT_TRIGGER,
        network: "mainnet",
        wasmHash: NEW_TRIGGER,
        abiJson: {},
      },
    });
    const triggers = (await registry()).filter((row) => row.kind === TemplateKind.DEPOSIT_TRIGGER);
    expect(triggers.map((row) => row.active)).toEqual([null, true, null]);
  });

  it("refuses the same build twice for a kind and network, retained or active", async () => {
    await expect(
      client.contractTemplate.create({
        data: {
          kind: TemplateKind.DEPOSIT_TRIGGER,
          network: NETWORK,
          wasmHash: NEW_TRIGGER,
          abiJson: {},
          active: null,
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
    await client.contractTemplate.create({
      data: {
        kind: TemplateKind.DEPOSIT_TRIGGER,
        network: NETWORK,
        wasmHash: OLD_TRIGGER,
        abiJson: {},
        active: null,
      },
    });
    await expect(
      client.contractTemplate.create({
        data: {
          kind: TemplateKind.DEPOSIT_TRIGGER,
          network: NETWORK,
          wasmHash: OLD_TRIGGER,
          abiJson: {},
          active: null,
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });
});

describe("retainWasmHashes (real database)", () => {
  it("adds both builds as retained rows and leaves the active rows alone", async () => {
    const before = await registry();
    await expect(retainWasmHashes(NETWORK, retained(), client)).resolves.toBe("retained");
    const after = await registry();
    expect(after.filter((row) => row.active === true)).toEqual(before);
    expect(after.filter((row) => row.active === null)).toEqual([
      {
        kind: TemplateKind.DEPOSIT_TRIGGER,
        wasmHash: OLD_TRIGGER,
        active: null,
        abiJson: OLD_TRIGGER_ABI,
      },
      { kind: TemplateKind.SWAPPER, wasmHash: OLD_SWAPPER, active: null, abiJson: OLD_SWAPPER_ABI },
    ]);
  });

  it("is a no-op when re-run, including with differently ordered ABI keys", async () => {
    await retainWasmHashes(NETWORK, retained(), client);
    const after = await registry();
    const reordered = retained({
      trigger: { abiJson: { specEntriesXdr: OLD_TRIGGER_ABI.specEntriesXdr } },
    });
    await expect(retainWasmHashes(NETWORK, reordered, client)).resolves.toBe("already-retained");
    expect(await registry()).toEqual(after);
  });

  it("refuses a partly registered set and writes nothing", async () => {
    await retainWasmHashes(NETWORK, retained().slice(0, 1), client);
    const before = await registry();
    await expect(retainWasmHashes(NETWORK, retained(), client)).rejects.toThrow("partly");
    expect(await registry()).toEqual(before);
  });

  it("refuses a kind without an active row and writes nothing", async () => {
    await client.contractTemplate.deleteMany({ where: { kind: TemplateKind.SWAPPER } });
    const before = await registry();
    await expect(retainWasmHashes(NETWORK, retained(), client)).rejects.toThrow("no active build");
    expect(await registry()).toEqual(before);
  });

  it("refuses retaining the active build itself", async () => {
    const before = await registry();
    await expect(
      retainWasmHashes(NETWORK, retained({ swapper: { wasmHash: NEW_SWAPPER } }), client),
    ).rejects.toThrow("is the active build");
    expect(await registry()).toEqual(before);
  });

  it("refuses a retained build already registered with other ABI metadata", async () => {
    await retainWasmHashes(NETWORK, retained(), client);
    const before = await registry();
    await expect(
      retainWasmHashes(
        NETWORK,
        retained({ trigger: { abiJson: abiWith("deposit", "other") } }),
        client,
      ),
    ).rejects.toThrow("other metadata");
    expect(await registry()).toEqual(before);
  });

  it("rolls back the first row when writing the second fails", async () => {
    const before = await registry();
    const failing = {
      $transaction: ((callback: (tx: unknown) => Promise<unknown>, options: unknown) =>
        client.$transaction(async (tx) => {
          let creates = 0;
          const proxy = {
            contractTemplate: {
              findUnique: tx.contractTemplate.findUnique.bind(tx.contractTemplate),
              create: async (input: Parameters<typeof tx.contractTemplate.create>[0]) => {
                if (++creates === 2) throw new Error("injected failure on the second row");
                return tx.contractTemplate.create(input);
              },
            },
          };
          return callback(proxy);
        }, options as never)) as unknown as PrismaClient["$transaction"],
    };
    await expect(retainWasmHashes(NETWORK, retained(), failing)).rejects.toThrow(
      "injected failure",
    );
    expect(await registry()).toEqual(before);
  });

  it("validates its input before any database access", async () => {
    await expect(retainWasmHashes(NETWORK, [], untouched)).rejects.toThrow("at least one row");
    await expect(
      retainWasmHashes(NETWORK, [retained()[0]!, retained()[0]!], untouched),
    ).rejects.toThrow("named once");
    await expect(
      retainWasmHashes(NETWORK, retained({ trigger: { abiJson: {} } }), untouched),
    ).rejects.toThrow("ABI metadata");
    await expect(
      retainWasmHashes(NETWORK, retained({ trigger: { wasmHash: "XYZ" } }), untouched),
    ).rejects.toThrow("64-character");
    await expect(
      retainWasmHashes(NETWORK, retained({ trigger: { wasmHash: "A".repeat(64) } }), untouched),
    ).rejects.toThrow("64-character");
  });

  it("applies the legacy-slot guard to the hash and the ABI before touching the database", async () => {
    await expect(
      retainWasmHashes(
        NETWORK,
        retained({ trigger: { wasmHash: CONDITIONAL_V2_WASM_HASHES.DEPOSIT_TRIGGER } }),
        untouched,
      ),
    ).rejects.toThrow("Conditional v2");
    await expect(
      retainWasmHashes(
        NETWORK,
        retained({ trigger: { abiJson: abiWith("deposit", "execute_v2") } }),
        untouched,
      ),
    ).rejects.toThrow("Conditional v2");
  });

  it("retries a serialization conflict, bounded to three attempts", async () => {
    const conflict = () =>
      new Prisma.PrismaClientKnownRequestError("conflict", {
        code: "P2034",
        clientVersion: "test",
      });
    let calls = 0;
    const flaky = {
      $transaction: ((callback: never, options: never) => {
        if (++calls <= 2) throw conflict();
        return client.$transaction(callback, options);
      }) as unknown as PrismaClient["$transaction"],
    };
    await expect(retainWasmHashes(NETWORK, retained(), flaky)).resolves.toBe("retained");
    expect(calls).toBe(3);
  });
});

describe("active-row writers and readers with retained rows", () => {
  beforeEach(async () => {
    await retainWasmHashes(NETWORK, retained(), client);
  });

  it("new deployments read only the active builds", async () => {
    const hashes = await getWasmHashesFromDb(
      [TemplateKind.DEPOSIT_TRIGGER, TemplateKind.SWAPPER, TemplateKind.PAYER],
      NETWORK,
    );
    expect(Object.fromEntries(hashes)).toEqual({
      DEPOSIT_TRIGGER: NEW_TRIGGER,
      SWAPPER: NEW_SWAPPER,
      PAYER,
    });
    expect(await getWasmHashFromDb(TemplateKind.DEPOSIT_TRIGGER, NETWORK)).toBe(NEW_TRIGGER);
    expect(await getWasmHashFromDb(TemplateKind.SWAPPER, NETWORK)).toBe(NEW_SWAPPER);
  });

  it("a kind with only a retained row has no active build to deploy", async () => {
    await client.contractTemplate.deleteMany({
      where: { kind: TemplateKind.SWAPPER, active: true },
    });
    expect(await getWasmHashFromDb(TemplateKind.SWAPPER, NETWORK)).toBeUndefined();
    expect((await getWasmHashesFromDb([TemplateKind.SWAPPER], NETWORK)).size).toBe(0);
  });

  it("setWasmHash changes only the active row and refuses to make a retained build active", async () => {
    const newerAbi = abiWith("deposit", "execute_swap_v1", "newer");
    await setWasmHash(TemplateKind.DEPOSIT_TRIGGER, NETWORK, "7".repeat(64), newerAbi);
    const after = await registry();
    expect(after.filter((row) => row.kind === TemplateKind.DEPOSIT_TRIGGER)).toEqual([
      {
        kind: TemplateKind.DEPOSIT_TRIGGER,
        wasmHash: OLD_TRIGGER,
        active: null,
        abiJson: OLD_TRIGGER_ABI,
      },
      {
        kind: TemplateKind.DEPOSIT_TRIGGER,
        wasmHash: "7".repeat(64),
        active: true,
        abiJson: newerAbi,
      },
    ]);
    await expect(
      setWasmHash(TemplateKind.DEPOSIT_TRIGGER, NETWORK, OLD_TRIGGER, OLD_TRIGGER_ABI),
    ).rejects.toThrow("retained build");
    expect(await registry()).toEqual(after);
  });

  it("setWasmHash refuses a retained build even when the kind has no active row", async () => {
    await client.contractTemplate.deleteMany({
      where: { kind: TemplateKind.SWAPPER, active: true },
    });
    const before = await registry();
    await expect(
      setWasmHash(TemplateKind.SWAPPER, NETWORK, OLD_SWAPPER, OLD_SWAPPER_ABI),
    ).rejects.toThrow("retained build");
    expect(await registry()).toEqual(before);
  });

  it("setWasmHash with the active hash keeps working (same-hash ABI sync)", async () => {
    const abi = abiWith("deposit", "execute_swap_v1", "resynced");
    await setWasmHash(TemplateKind.DEPOSIT_TRIGGER, NETWORK, NEW_TRIGGER, abi, {
      expectedCurrentHash: NEW_TRIGGER,
    });
    const rows = await registry();
    expect(rows.find((row) => row.wasmHash === NEW_TRIGGER)).toMatchObject({
      active: true,
      abiJson: abi,
    });
    expect(rows.find((row) => row.wasmHash === OLD_TRIGGER)).toMatchObject({
      active: null,
      abiJson: OLD_TRIGGER_ABI,
    });
  });

  it("switchWasmHashes moves only the active rows and never back to a retained build", async () => {
    const forward = [
      {
        kind: TemplateKind.DEPOSIT_TRIGGER,
        wasmHash: "8".repeat(64),
        abiJson: abiWith("deposit", "execute_swap_v1", "v3"),
        expectedCurrentHash: NEW_TRIGGER,
      },
    ];
    await expect(switchWasmHashes(NETWORK, forward, client)).resolves.toBe("switched");
    let rows = await registry();
    expect(rows.filter((row) => row.active === null).map((row) => row.wasmHash)).toEqual([
      OLD_TRIGGER,
      OLD_SWAPPER,
    ]);
    expect(await getWasmHashFromDb(TemplateKind.DEPOSIT_TRIGGER, NETWORK)).toBe("8".repeat(64));

    rows = await registry();
    const back = [
      {
        kind: TemplateKind.SWAPPER,
        wasmHash: OLD_SWAPPER,
        abiJson: OLD_SWAPPER_ABI,
        expectedCurrentHash: NEW_SWAPPER,
      },
    ];
    await expect(switchWasmHashes(NETWORK, back, client)).rejects.toThrow("retained build");
    expect(await registry()).toEqual(rows);
  });
});
