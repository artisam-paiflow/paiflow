import { Prisma, type PrismaClient, TemplateKind } from "@prisma/client";
import { xdr } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONDITIONAL_V2_WASM_HASHES } from "@/lib/stellar/conditional-artifacts";
import { type RegistrySwitchRow, switchWasmHashes } from "@/lib/stellar/template-db";
import { scratchDatabase } from "@/tests/helpers/scratch-database";

const NETWORK = "testnet";
const OLD_TRIGGER = "1".repeat(64);
const OLD_SWAPPER = "2".repeat(64);
const NEW_TRIGGER = "3".repeat(64);
const NEW_SWAPPER = "4".repeat(64);
const OLD_ABI = { specEntriesXdr: ["old-evidence"] };

function abiWith(...functions: string[]) {
  return {
    specEntriesXdr: functions.map((name) =>
      xdr.ScSpecEntry.scSpecEntryFunctionV0(
        new xdr.ScSpecFunctionV0({ doc: "", name, inputs: [], outputs: [] }),
      ).toXDR("base64"),
    ),
  };
}

function rows(over: Partial<Record<"trigger" | "swapper", Partial<RegistrySwitchRow>>> = {}) {
  return [
    {
      kind: TemplateKind.DEPOSIT_TRIGGER,
      wasmHash: NEW_TRIGGER,
      abiJson: abiWith("deposit", "execute_swap_v1"),
      expectedCurrentHash: OLD_TRIGGER,
      ...over.trigger,
    },
    {
      kind: TemplateKind.SWAPPER,
      wasmHash: NEW_SWAPPER,
      abiJson: abiWith("execute_step", "execute_step_protected"),
      expectedCurrentHash: OLD_SWAPPER,
      ...over.swapper,
    },
  ];
}

const scratch = scratchDatabase();
let client: PrismaClient;

beforeAll(async () => {
  client = await scratch.start();
});
afterAll(async () => {
  await scratch.stop();
});
beforeEach(async () => {
  await client.contractTemplate.deleteMany();
  await client.contractTemplate.createMany({
    data: [
      {
        kind: TemplateKind.DEPOSIT_TRIGGER,
        network: NETWORK,
        wasmHash: OLD_TRIGGER,
        abiJson: OLD_ABI,
      },
      { kind: TemplateKind.SWAPPER, network: NETWORK, wasmHash: OLD_SWAPPER, abiJson: OLD_ABI },
      { kind: TemplateKind.PAYER, network: NETWORK, wasmHash: "5".repeat(64), abiJson: OLD_ABI },
    ],
  });
});

async function registry() {
  const found = await client.contractTemplate.findMany({
    where: { network: NETWORK },
    orderBy: { kind: "asc" },
    select: { kind: true, wasmHash: true, abiJson: true },
  });
  return Object.fromEntries(found.map((row) => [row.kind, row]));
}

describe("switchWasmHashes (real database)", () => {
  it("switches both rows with their new ABI and leaves other kinds alone", async () => {
    const before = await registry();
    await expect(switchWasmHashes(NETWORK, rows(), client)).resolves.toBe("switched");
    const after = await registry();
    expect(after.DEPOSIT_TRIGGER).toEqual({
      kind: TemplateKind.DEPOSIT_TRIGGER,
      wasmHash: NEW_TRIGGER,
      abiJson: abiWith("deposit", "execute_swap_v1"),
    });
    expect(after.SWAPPER?.wasmHash).toBe(NEW_SWAPPER);
    expect(after.PAYER).toEqual(before.PAYER);
  });

  it("is a no-op when re-run after a completed switch", async () => {
    await switchWasmHashes(NETWORK, rows(), client);
    const after = await registry();
    await expect(switchWasmHashes(NETWORK, rows(), client)).resolves.toBe("already-switched");
    expect(await registry()).toEqual(after);
  });

  it("refuses the whole switch when one row's current hash is not the expected one", async () => {
    const before = await registry();
    await expect(
      switchWasmHashes(NETWORK, rows({ swapper: { expectedCurrentHash: "9".repeat(64) } }), client),
    ).rejects.toThrow("nothing was switched");
    expect(await registry()).toEqual(before);
  });

  it("refuses a missing row instead of creating it", async () => {
    await client.contractTemplate.deleteMany({ where: { kind: TemplateKind.SWAPPER } });
    const before = await registry();
    await expect(switchWasmHashes(NETWORK, rows(), client)).rejects.toThrow("no row");
    expect(await registry()).toEqual(before);
  });

  it("refuses rows that are partly switched", async () => {
    await client.contractTemplate.update({
      where: {
        active_build: { kind: TemplateKind.DEPOSIT_TRIGGER, network: NETWORK, active: true },
      },
      data: { wasmHash: NEW_TRIGGER },
    });
    const before = await registry();
    await expect(switchWasmHashes(NETWORK, rows(), client)).rejects.toThrow("partly switched");
    expect(await registry()).toEqual(before);
  });

  it("rolls back the first row when writing the second fails", async () => {
    const before = await registry();
    // Fail the second update inside the real transaction, after the first
    // update has been executed against Postgres.
    const failing = {
      $transaction: ((callback: (tx: unknown) => Promise<unknown>, options: unknown) =>
        client.$transaction(async (tx) => {
          let updates = 0;
          const proxy = {
            contractTemplate: {
              findUnique: tx.contractTemplate.findUnique.bind(tx.contractTemplate),
              update: async (input: Parameters<typeof tx.contractTemplate.update>[0]) => {
                if (++updates === 2) throw new Error("injected failure on the second row");
                return tx.contractTemplate.update(input);
              },
            },
          };
          return callback(proxy);
        }, options as never)) as unknown as PrismaClient["$transaction"],
    };
    await expect(switchWasmHashes(NETWORK, rows(), failing)).rejects.toThrow("injected failure");
    expect(await registry()).toEqual(before);
  });

  it("refuses a conditional-v2 hash or ABI before touching the database", async () => {
    const before = await registry();
    const untouched = {
      $transaction: (() => {
        throw new Error("database touched");
      }) as unknown as PrismaClient["$transaction"],
    };
    await expect(
      switchWasmHashes(
        NETWORK,
        rows({ trigger: { wasmHash: CONDITIONAL_V2_WASM_HASHES.DEPOSIT_TRIGGER } }),
        untouched,
      ),
    ).rejects.toThrow("Conditional v2");
    await expect(
      switchWasmHashes(
        NETWORK,
        rows({ trigger: { abiJson: abiWith("deposit", "execute_v2") } }),
        untouched,
      ),
    ).rejects.toThrow("Conditional v2");
    expect(await registry()).toEqual(before);
  });

  it("validates its input before any database access", async () => {
    const untouched = {
      $transaction: (() => {
        throw new Error("database touched");
      }) as unknown as PrismaClient["$transaction"],
    };
    await expect(switchWasmHashes(NETWORK, [], untouched)).rejects.toThrow("at least one row");
    await expect(switchWasmHashes(NETWORK, [rows()[0]!, rows()[0]!], untouched)).rejects.toThrow(
      "each kind once",
    );
    await expect(
      switchWasmHashes(NETWORK, rows({ trigger: { abiJson: {} } }), untouched),
    ).rejects.toThrow("ABI metadata");
    await expect(
      switchWasmHashes(NETWORK, rows({ trigger: { expectedCurrentHash: NEW_TRIGGER } }), untouched),
    ).rejects.toThrow("equals the expected current hash");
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
    await expect(switchWasmHashes(NETWORK, rows(), flaky)).resolves.toBe("switched");
    expect(calls).toBe(3);
    let attempts = 0;
    const always = {
      $transaction: (() => {
        attempts++;
        throw conflict();
      }) as unknown as PrismaClient["$transaction"],
    };
    await expect(switchWasmHashes(NETWORK, rows(), always)).rejects.toThrow("conflict");
    expect(attempts).toBe(3);
  });
});
