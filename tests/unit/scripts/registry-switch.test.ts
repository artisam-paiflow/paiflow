import { TemplateKind } from "@prisma/client";
import { xdr } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { CONDITIONAL_V2_WASM_HASHES } from "@/lib/stellar/conditional-artifacts";
import {
  describeDatabase,
  parseSwitchArgs,
  planSwitch,
  runSwitch,
  specFunctionNames,
} from "../../../scripts/registry-switch";
import { sha256Hex } from "../../../scripts/wasm-upload-only";

/** A minimal valid WASM module whose only content is a `contractspecv0`
 *  custom section declaring the named functions. */
function fakeContractWasm(...functions: string[]): Buffer {
  const payload = Buffer.concat(
    functions.map((name) =>
      xdr.ScSpecEntry.scSpecEntryFunctionV0(
        new xdr.ScSpecFunctionV0({ doc: "", name, inputs: [], outputs: [] }),
      ).toXDR(),
    ),
  );
  const name = Buffer.from("contractspecv0");
  const leb = (n: number) => {
    const out: number[] = [];
    do {
      let byte = n & 0x7f;
      n >>>= 7;
      if (n) byte |= 0x80;
      out.push(byte);
    } while (n);
    return Buffer.from(out);
  };
  const body = Buffer.concat([leb(name.length), name, payload]);
  return Buffer.concat([
    Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
    Buffer.from([0x00]),
    leb(body.length),
    body,
  ]);
}

const OLD_TRIGGER = "1".repeat(64);
const OLD_SWAPPER = "2".repeat(64);
const TRIGGER_WASM = fakeContractWasm("deposit", "execute_v1", "execute_swap_v1");
const SWAPPER_WASM = fakeContractWasm("execute_step", "execute_step_protected");
const NEW_TRIGGER = sha256Hex(TRIGGER_WASM);
const NEW_SWAPPER = sha256Hex(SWAPPER_WASM);

const ARGV = [
  "--network=testnet",
  "--trigger=build/deposit_trigger.wasm",
  `--expect-trigger=${OLD_TRIGGER}`,
  "--swapper=build/paiflow_swapper.wasm",
  `--expect-swapper=${OLD_SWAPPER}`,
];

function deps(
  over: {
    files?: Record<string, Buffer>;
    live?: (hash: string) => number | null;
    current?: Partial<Record<TemplateKind, string>>;
  } = {},
) {
  const files: Record<string, Buffer> = {
    "build/deposit_trigger.wasm": TRIGGER_WASM,
    "build/paiflow_swapper.wasm": SWAPPER_WASM,
    ...over.files,
  };
  const current = over.current ?? {
    [TemplateKind.DEPOSIT_TRIGGER]: OLD_TRIGGER,
    [TemplateKind.SWAPPER]: OLD_SWAPPER,
  };
  return {
    readFile: vi.fn((path: string) => {
      const file = files[path];
      if (!file) throw new Error(`no such file ${path}`);
      return file;
    }),
    codeLiveUntil: vi.fn(async (hash: string) => (over.live ? over.live(hash) : 9_000_000)),
    latestLedger: vi.fn(async () => 6_000_000),
    currentHashes: vi.fn(async () => new Map(Object.entries(current) as [TemplateKind, string][])),
  };
}

describe("parseSwitchArgs", () => {
  it("parses a dry run by default and --apply explicitly", () => {
    const parsed = parseSwitchArgs(ARGV);
    expect(parsed.apply).toBe(false);
    expect(parsed.network).toBe("testnet");
    expect(parsed.rows).toEqual([
      {
        kind: TemplateKind.DEPOSIT_TRIGGER,
        file: "build/deposit_trigger.wasm",
        expectedCurrentHash: OLD_TRIGGER,
      },
      {
        kind: TemplateKind.SWAPPER,
        file: "build/paiflow_swapper.wasm",
        expectedCurrentHash: OLD_SWAPPER,
      },
    ]);
    expect(parseSwitchArgs([...ARGV, "--apply"]).apply).toBe(true);
  });

  it("requires the network, both files and both expected hashes", () => {
    expect(() => parseSwitchArgs(ARGV.slice(1))).toThrow("--network");
    expect(() => parseSwitchArgs(ARGV.filter((a) => !a.startsWith("--swapper=")))).toThrow(
      "--swapper and --expect-swapper",
    );
    expect(() => parseSwitchArgs(ARGV.filter((a) => !a.startsWith("--expect-trigger")))).toThrow(
      "--trigger and --expect-trigger",
    );
    expect(() =>
      parseSwitchArgs(
        ARGV.map((a) => (a.startsWith("--expect-trigger") ? "--expect-trigger=abc" : a)),
      ),
    ).toThrow("64-character");
  });

  it("refuses unknown, repeated and bare arguments", () => {
    expect(() => parseSwitchArgs([...ARGV, "--payer=x.wasm"])).toThrow("unknown flag --payer");
    expect(() => parseSwitchArgs([...ARGV, "--network=mainnet"])).toThrow("given twice");
    expect(() => parseSwitchArgs([...ARGV, "stray.wasm"])).toThrow("unexpected argument");
    expect(() => parseSwitchArgs(["--network=devnet", ...ARGV.slice(1)])).toThrow("--network");
  });
});

describe("planSwitch", () => {
  it("plans both rows from the exact files, writing nothing", async () => {
    const d = deps();
    const plan = await planSwitch(parseSwitchArgs(ARGV), d);
    expect(plan.rows.map((row) => [row.kind, row.from, row.to, row.status])).toEqual([
      [TemplateKind.DEPOSIT_TRIGGER, OLD_TRIGGER, NEW_TRIGGER, "will-switch"],
      [TemplateKind.SWAPPER, OLD_SWAPPER, NEW_SWAPPER, "will-switch"],
    ]);
    expect(specFunctionNames(plan.changes[0]!.abiJson as { specEntriesXdr: string[] })).toContain(
      "execute_swap_v1",
    );
    expect(plan.changes.map((change) => change.expectedCurrentHash)).toEqual([
      OLD_TRIGGER,
      OLD_SWAPPER,
    ]);
    expect(d.codeLiveUntil).toHaveBeenCalledWith(NEW_TRIGGER);
    expect(d.codeLiveUntil).toHaveBeenCalledWith(NEW_SWAPPER);
  });

  it("refuses when a row's current hash differs from the expected one", async () => {
    await expect(
      planSwitch(
        parseSwitchArgs(ARGV),
        deps({ current: { DEPOSIT_TRIGGER: "9".repeat(64), SWAPPER: OLD_SWAPPER } }),
      ),
    ).rejects.toThrow(`registry holds ${"9".repeat(64)}`);
  });

  it("refuses a build that is not on the network yet, or whose TTL has ended", async () => {
    await expect(
      planSwitch(
        parseSwitchArgs(ARGV),
        deps({ live: (h) => (h === NEW_SWAPPER ? null : 9_000_000) }),
      ),
    ).rejects.toThrow("upload-only first");
    // RPC still returns archived code until it is evicted.
    await expect(
      planSwitch(
        parseSwitchArgs(ARGV),
        deps({ live: (h) => (h === NEW_TRIGGER ? 5_999_999 : 9_000_000) }),
      ),
    ).rejects.toThrow("archived");
  });

  it("refuses the wrong file for a kind, or a build without the protected entry point", async () => {
    const swapped = ARGV.map((a) =>
      a.startsWith("--trigger=")
        ? "--trigger=build/paiflow_swapper.wasm"
        : a.startsWith("--swapper=")
          ? "--swapper=build/deposit_trigger.wasm"
          : a,
    );
    await expect(planSwitch(parseSwitchArgs(swapped), deps())).rejects.toThrow(
      "expected a file named deposit_trigger.wasm",
    );
    await expect(
      planSwitch(
        parseSwitchArgs(ARGV),
        deps({
          files: { "build/deposit_trigger.wasm": fakeContractWasm("deposit", "execute_v1") },
        }),
      ),
    ).rejects.toThrow("does not export execute_swap_v1");
  });

  it("refuses a conditional-v2 build in a legacy slot", async () => {
    await expect(
      planSwitch(
        parseSwitchArgs(ARGV),
        deps({
          files: {
            "build/deposit_trigger.wasm": fakeContractWasm("execute_swap_v1", "execute_v2"),
          },
        }),
      ),
    ).rejects.toThrow("Conditional v2");
    expect(CONDITIONAL_V2_WASM_HASHES.DEPOSIT_TRIGGER).toMatch(/^[a-f0-9]{64}$/);
  });

  it("reports an already-completed switch and refuses a partly switched registry", async () => {
    const done = await planSwitch(
      parseSwitchArgs(ARGV),
      deps({ current: { DEPOSIT_TRIGGER: NEW_TRIGGER, SWAPPER: NEW_SWAPPER } }),
    );
    expect(done.rows.map((row) => row.status)).toEqual(["already-switched", "already-switched"]);
    await expect(
      planSwitch(
        parseSwitchArgs(ARGV),
        deps({ current: { DEPOSIT_TRIGGER: NEW_TRIGGER, SWAPPER: OLD_SWAPPER } }),
      ),
    ).rejects.toThrow("partly switched");
  });
});

describe("runSwitch", () => {
  it("a dry run plans but never calls the writer", async () => {
    const write = vi.fn(async () => "switched" as const);
    const { plan, result } = await runSwitch(parseSwitchArgs(ARGV), deps(), write);
    expect(result).toBe("dry-run");
    expect(plan.rows).toHaveLength(2);
    expect(write).not.toHaveBeenCalled();
  });

  it("--apply hands exactly the planned rows to the transactional writer", async () => {
    const write = vi.fn(async () => "switched" as const);
    const { plan, result } = await runSwitch(parseSwitchArgs([...ARGV, "--apply"]), deps(), write);
    expect(result).toBe("switched");
    expect(write).toHaveBeenCalledWith("testnet", plan.changes);
  });

  it("a refused plan never reaches the writer, with or without --apply", async () => {
    const write = vi.fn(async () => "switched" as const);
    await expect(
      runSwitch(
        parseSwitchArgs([...ARGV, "--apply"]),
        deps({ current: { DEPOSIT_TRIGGER: "9".repeat(64), SWAPPER: OLD_SWAPPER } }),
        write,
      ),
    ).rejects.toThrow("registry holds");
    expect(write).not.toHaveBeenCalled();
  });
});

describe("describeDatabase", () => {
  it("shows host, port and database name but never credentials", () => {
    const shown = describeDatabase(
      "postgresql://user:secret@db.example:5432/paiflow?schema=public",
    );
    expect(shown).toBe("db.example:5432/paiflow");
    expect(shown).not.toContain("secret");
    expect(describeDatabase(undefined)).toContain("not set");
  });
});
