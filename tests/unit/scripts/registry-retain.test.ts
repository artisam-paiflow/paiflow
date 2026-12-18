import { TemplateKind } from "@prisma/client";
import { xdr } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { contentHash } from "@/lib/flow-templates/content-hash";
import { extractWasmAbi } from "@/lib/stellar/wasm-abi";
import {
  type PinnedNode,
  type RegistryRow,
  RETAIN_TARGETS,
  parseRetainArgs,
  pinnedNodesOf,
  planRetain,
  runRetain,
} from "../../../scripts/registry-retain";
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

const OLD_TRIGGER_WASM = fakeContractWasm("deposit", "execute_v1");
const OLD_SWAPPER_WASM = fakeContractWasm("execute_step");
const OLD_TRIGGER = sha256Hex(OLD_TRIGGER_WASM);
const OLD_SWAPPER = sha256Hex(OLD_SWAPPER_WASM);
const TRIGGER_ABI = extractWasmAbi(OLD_TRIGGER_WASM, OLD_TRIGGER);
const SWAPPER_ABI = extractWasmAbi(OLD_SWAPPER_WASM, OLD_SWAPPER);
const NEW_TRIGGER = "3".repeat(64);
const NEW_SWAPPER = "4".repeat(64);
/** Test targets: the same shape as RETAIN_TARGETS, with the fake builds' hashes. */
const TARGETS = [
  { flag: "trigger", kind: TemplateKind.DEPOSIT_TRIGGER, wasmHash: OLD_TRIGGER },
  { flag: "swapper", kind: TemplateKind.SWAPPER, wasmHash: OLD_SWAPPER },
];
const ARGV = ["--network=testnet", "--trigger=old/trigger.wasm", "--swapper=old/swapper.wasm"];
const ACTIVE: RegistryRow[] = [
  { kind: TemplateKind.DEPOSIT_TRIGGER, wasmHash: NEW_TRIGGER, active: true, abiJson: {} },
  { kind: TemplateKind.SWAPPER, wasmHash: NEW_SWAPPER, active: true, abiJson: {} },
];
const RETAINED: RegistryRow[] = [
  { kind: TemplateKind.DEPOSIT_TRIGGER, wasmHash: OLD_TRIGGER, active: null, abiJson: TRIGGER_ABI },
  { kind: TemplateKind.SWAPPER, wasmHash: OLD_SWAPPER, active: null, abiJson: SWAPPER_ABI },
];

function deps(
  over: {
    files?: Record<string, Buffer>;
    live?: (hash: string) => number | null;
    rows?: RegistryRow[];
    pinned?: PinnedNode[];
  } = {},
) {
  const files: Record<string, Buffer> = {
    "old/trigger.wasm": OLD_TRIGGER_WASM,
    "old/swapper.wasm": OLD_SWAPPER_WASM,
    ...over.files,
  };
  return {
    readFile: vi.fn((path: string) => {
      const file = files[path];
      if (!file) throw new Error(`no such file ${path}`);
      return file;
    }),
    codeLiveUntil: vi.fn(async (hash: string) => (over.live ? over.live(hash) : 9_000_000)),
    latestLedger: vi.fn(async () => 6_000_000),
    registryRows: vi.fn(async () => over.rows ?? ACTIVE),
    pinnedNodes: vi.fn(async () => over.pinned ?? []),
  };
}

function pin(over: Partial<PinnedNode> = {}): PinnedNode {
  return {
    versionId: "v1",
    nodeId: "t",
    templateKind: TemplateKind.DEPOSIT_TRIGGER,
    wasmHash: OLD_TRIGGER,
    abiHash: contentHash(TRIGGER_ABI),
    retired: false,
    expired: false,
    ...over,
  };
}

describe("RETAIN_TARGETS", () => {
  it("names exactly the two builds D1 replaced, not the older trigger", () => {
    expect(RETAIN_TARGETS).toEqual([
      {
        flag: "trigger",
        kind: TemplateKind.DEPOSIT_TRIGGER,
        wasmHash: "2bd7fd8d6251092f49833513f50e3c04b9188f8da47a7cb73e5c84b521dc16ec",
      },
      {
        flag: "swapper",
        kind: TemplateKind.SWAPPER,
        wasmHash: "b26ca591192cf9c092447585f487a2b754e6285dfde7804df144f8116196fe46",
      },
    ]);
    expect(JSON.stringify(RETAIN_TARGETS)).not.toContain("501864f2");
  });

  it("refuses files that are not the exact retained builds by default", async () => {
    await expect(planRetain(parseRetainArgs(ARGV), deps())).rejects.toThrow(
      "not the retained build 2bd7fd8d",
    );
  });
});

describe("parseRetainArgs", () => {
  it("parses a dry run by default and --apply explicitly", () => {
    expect(parseRetainArgs(ARGV)).toEqual({
      network: "testnet",
      apply: false,
      files: [
        { flag: "trigger", file: "old/trigger.wasm" },
        { flag: "swapper", file: "old/swapper.wasm" },
      ],
    });
    expect(parseRetainArgs([...ARGV, "--apply"]).apply).toBe(true);
  });

  it.each([
    [ARGV.slice(1), "--network=testnet"],
    [["--network=mainnet", ...ARGV.slice(1)], "--network=testnet"],
    [ARGV.slice(0, 2), "--swapper is required"],
    [[...ARGV, "--expect-trigger=abc"], "unknown flag"],
    [[...ARGV, "--trigger=other.wasm"], "given twice"],
    [[...ARGV, "--apply", "--apply"], "given twice"],
    [[...ARGV, "stray"], "unexpected argument"],
  ])("refuses %j", (argv, message) => {
    expect(() => parseRetainArgs(argv)).toThrow(message);
  });
});

describe("planRetain", () => {
  it("plans both rows with their ABI digest and never writes", async () => {
    const d = deps();
    const plan = await planRetain(parseRetainArgs(ARGV), d, TARGETS);
    expect(plan.rows).toEqual([
      {
        kind: TemplateKind.DEPOSIT_TRIGGER,
        file: "old/trigger.wasm",
        wasmHash: OLD_TRIGGER,
        sizeBytes: OLD_TRIGGER_WASM.length,
        liveUntilLedger: 9_000_000,
        specEntries: 2,
        abiDigest: contentHash(TRIGGER_ABI),
        activeHash: NEW_TRIGGER,
        status: "will-retain",
        pinnedVersions: { matching: [], differing: [] },
      },
      expect.objectContaining({
        kind: TemplateKind.SWAPPER,
        wasmHash: OLD_SWAPPER,
        abiDigest: contentHash(SWAPPER_ABI),
        activeHash: NEW_SWAPPER,
        status: "will-retain",
      }),
    ]);
    expect(plan.builds).toEqual([
      { kind: TemplateKind.DEPOSIT_TRIGGER, wasmHash: OLD_TRIGGER, abiJson: TRIGGER_ABI },
      { kind: TemplateKind.SWAPPER, wasmHash: OLD_SWAPPER, abiJson: SWAPPER_ABI },
    ]);
    expect(d.registryRows).toHaveBeenCalledWith("testnet", [
      TemplateKind.DEPOSIT_TRIGGER,
      TemplateKind.SWAPPER,
    ]);
    expect(d.pinnedNodes).toHaveBeenCalledWith("testnet", [OLD_TRIGGER, OLD_SWAPPER]);
  });

  it("reports pinned versions whose ABI digest matches or differs, without refusing", async () => {
    const differing = pin({ versionId: "v2", abiHash: contentHash({}) });
    const plan = await planRetain(
      parseRetainArgs(ARGV),
      deps({
        pinned: [
          pin(),
          differing,
          // Another kind pinning the same hash is not this build's pin.
          pin({ versionId: "v3", templateKind: TemplateKind.PAYER }),
        ],
      }),
      TARGETS,
    );
    expect(plan.rows[0]!.pinnedVersions).toEqual({ matching: [pin()], differing: [differing] });
    expect(plan.rows[1]!.pinnedVersions).toEqual({ matching: [], differing: [] });
  });

  it("reports already-retained rows on a re-run", async () => {
    const plan = await planRetain(
      parseRetainArgs(ARGV),
      deps({ rows: [...ACTIVE, ...RETAINED] }),
      TARGETS,
    );
    expect(plan.rows.map((row) => row.status)).toEqual(["already-retained", "already-retained"]);
  });

  it("refuses a partly retained set", async () => {
    await expect(
      planRetain(parseRetainArgs(ARGV), deps({ rows: [...ACTIVE, RETAINED[0]!] }), TARGETS),
    ).rejects.toThrow("partly registered");
  });

  it("refuses a build registered with other ABI metadata", async () => {
    await expect(
      planRetain(
        parseRetainArgs(ARGV),
        deps({ rows: [...ACTIVE, { ...RETAINED[0]!, abiJson: {} }, RETAINED[1]!] }),
        TARGETS,
      ),
    ).rejects.toThrow("other metadata");
  });

  it("refuses when a kind has no active build, or the build is the active one", async () => {
    await expect(
      planRetain(parseRetainArgs(ARGV), deps({ rows: ACTIVE.slice(0, 1) }), TARGETS),
    ).rejects.toThrow("SWAPPER@testnet: no active build");
    await expect(
      planRetain(
        parseRetainArgs(ARGV),
        deps({ rows: [ACTIVE[0]!, { ...ACTIVE[1]!, wasmHash: OLD_SWAPPER }] }),
        TARGETS,
      ),
    ).rejects.toThrow("is the active build");
  });

  it("refuses a file whose bytes are not the named build", async () => {
    await expect(
      planRetain(
        parseRetainArgs(ARGV),
        deps({ files: { "old/trigger.wasm": OLD_SWAPPER_WASM } }),
        TARGETS,
      ),
    ).rejects.toThrow(`hashes to ${OLD_SWAPPER}, not the retained build ${OLD_TRIGGER}`);
  });

  it("refuses code that is missing or archived on the network", async () => {
    await expect(
      planRetain(
        parseRetainArgs(ARGV),
        deps({ live: (hash) => (hash === OLD_SWAPPER ? null : 9_000_000) }),
        TARGETS,
      ),
    ).rejects.toThrow("is not on testnet");
    await expect(
      planRetain(parseRetainArgs(ARGV), deps({ live: () => 5_999_999 }), TARGETS),
    ).rejects.toThrow("archived");
  });

  it("applies the legacy-slot guard to the extracted ABI", async () => {
    const v2 = fakeContractWasm("deposit", "execute_v2");
    const targets = [{ ...TARGETS[0]!, wasmHash: sha256Hex(v2) }];
    await expect(
      planRetain(
        { network: "testnet", apply: false, files: [{ flag: "trigger", file: "v2.wasm" }] },
        deps({ files: { "v2.wasm": v2 } }),
        targets,
      ),
    ).rejects.toThrow("Conditional v2");
  });
});

describe("runRetain", () => {
  it("never calls the writer on a dry run", async () => {
    const write = vi.fn();
    const { result } = await runRetain(parseRetainArgs(ARGV), deps(), write, TARGETS);
    expect(result).toBe("dry-run");
    expect(write).not.toHaveBeenCalled();
  });

  it("writes the planned builds with --apply", async () => {
    const write = vi.fn(async () => "retained" as const);
    const { result } = await runRetain(
      parseRetainArgs([...ARGV, "--apply"]),
      deps(),
      write,
      TARGETS,
    );
    expect(result).toBe("retained");
    expect(write).toHaveBeenCalledExactlyOnceWith("testnet", [
      { kind: TemplateKind.DEPOSIT_TRIGGER, wasmHash: OLD_TRIGGER, abiJson: TRIGGER_ABI },
      { kind: TemplateKind.SWAPPER, wasmHash: OLD_SWAPPER, abiJson: SWAPPER_ABI },
    ]);
  });

  it("does not write when planning fails", async () => {
    const write = vi.fn();
    await expect(
      runRetain(parseRetainArgs([...ARGV, "--apply"]), deps({ rows: [] }), write, TARGETS),
    ).rejects.toThrow("no active build");
    expect(write).not.toHaveBeenCalled();
  });
});

describe("pinnedNodesOf", () => {
  const now = new Date("2026-12-18T00:00:00Z");
  const base = {
    id: "v1",
    retiredAt: null,
    expiresAt: null,
    templateRetiredAt: null,
  };
  const node = (wasmHash: string, extra: Record<string, unknown> = {}) => ({
    nodeId: "t",
    templateKind: "DEPOSIT_TRIGGER",
    wasmHash,
    abiHash: "d".repeat(64),
    policyVersion: 0,
    ...extra,
  });

  it("returns only the nodes pinning a named hash, with the version's state", () => {
    const artifacts = { nodes: [node(OLD_TRIGGER), node("9".repeat(64), { nodeId: "p" })] };
    expect(pinnedNodesOf({ ...base, artifacts }, [OLD_TRIGGER], now)).toEqual([
      {
        versionId: "v1",
        nodeId: "t",
        templateKind: "DEPOSIT_TRIGGER",
        wasmHash: OLD_TRIGGER,
        abiHash: "d".repeat(64),
        retired: false,
        expired: false,
      },
    ]);
    const states = [
      { retiredAt: now, retired: true, expired: false },
      { templateRetiredAt: now, retired: true, expired: false },
      { expiresAt: now, retired: false, expired: true },
      { expiresAt: new Date("2027-01-01T00:00:00Z"), retired: false, expired: false },
    ];
    for (const { retired, expired, ...dates } of states)
      expect(pinnedNodesOf({ ...base, ...dates, artifacts }, [OLD_TRIGGER], now)[0]).toMatchObject({
        retired,
        expired,
      });
  });

  it.each([null, [], "x", {}, { nodes: "x" }, { nodes: [null, 1, { wasmHash: OLD_TRIGGER }] }])(
    "yields nothing for malformed evidence %j",
    (artifacts) => {
      expect(pinnedNodesOf({ ...base, artifacts }, [OLD_TRIGGER], now)).toEqual([]);
    },
  );
});
