import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { format, resolveConfig } from "prettier";
import { describe, expect, it } from "vitest";
import { SPRINTS } from "../../../scripts/instawards-sprint";
import {
  type Flow,
  type FlowList,
  NOT_YET_RECORDED,
  renderPage,
  renderSprintPage,
  units,
} from "../../../scripts/instawards-transactions-page";

const hash = (c: string) => c.repeat(64);

function flow(id: string, txHash: string, deployTxHash: string): Flow {
  return {
    n: 1,
    deploymentId: `${id}-0000-0000-0000-000000000000`,
    confirmedAt: "2026-12-18T10:00:00.000Z",
    owner: "sandbox",
    signer: "GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUV",
    deployTxHash,
    swapper: "CABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUV",
    swaps: [
      {
        txHash,
        ledger: 100,
        occurredAt: "2026-12-18T10:01:00Z",
        amountInStroops: "100000000",
        amountOutStroops: "10000000",
      },
    ],
  };
}

const live: FlowList = {
  name: "swapper-flows-live-2026-12-20.json",
  flows: [flow("bbbbbbbb", hash("b"), hash("c"))],
};
const archive: FlowList = {
  name: "d1/14-swapper-flows.json",
  flows: [flow("aaaaaaaa", hash("a"), hash("d"))],
};

describe("renderPage, Sprint 2", () => {
  const page = renderPage({ sprint: SPRINTS[2], archive: null, live, mentions: new Map() });

  it("has only the live list, with none of Sprint 1's archive wording", () => {
    expect(page).not.toMatch(/archive/i);
    expect(page).not.toMatch(/September/);
    expect(page).not.toContain("d1/14-swapper-flows.json");
    expect(page).not.toContain("two databases");
    expect(page.match(/^## /gm)).toEqual(["## ", "## ", "## "]);
    expect(page).not.toMatch(/^### /m);
  });

  it("links the Sprint 2 SOW, not the phase 1 SOW", () => {
    expect(page).toContain("](../../../instawards-sprint-2-sow.md)");
    expect(page).not.toContain("instawards-phase-1-sow");
  });

  it("lists the live settlements and names the snapshot and the sprint flag", () => {
    expect(page).toContain(`/tx/${hash("b")}`);
    expect(page).toContain(`/tx/${hash("c")}`);
    expect(page).toContain("| 1 | 1 | [`swapper-flows-live-2026-12-20.json`]");
    expect(page).toContain("`pnpm instawards:transactions --sprint=2` from swapper-flows-live");
  });

  it("names the existing factory but not Sprint 1's swapper binary, and links its own evidence README", () => {
    // SOW §4.1: Sprint 2 deploys through the existing factory, so the factory is
    // shared; the swapper WASM is Sprint 1's own and must not appear.
    const s1 = SPRINTS[1].contracts;
    expect(page).toContain(`/contract/${s1.factory!})`);
    expect(page).not.toContain(s1.swapperWasm!);
    expect(page).not.toContain(s1.swapperWasm!.slice(0, 8));
    expect(page).not.toContain("../../evidence/");
    expect(page).not.toContain("#how-to-verify-the-router");
    expect(page).toContain("[Sprint 2 evidence index](README.md)");
  });

  it("links the D1 trigger and swapper binaries recorded for Sprint 2", () => {
    expect(page).not.toContain(NOT_YET_RECORDED);
    expect(page).toContain(`/wasm/${SPRINTS[2].contracts.swapperWasm!})`);
    expect(page).toContain(`/wasm/${SPRINTS[2].contracts.triggerWasm!})`);
  });

  it("says each unrecorded identity is to be recorded after the D1 upload", () => {
    const unrecorded = renderPage({
      sprint: {
        ...SPRINTS[2],
        contracts: { ...SPRINTS[2].contracts, swapperWasm: null, triggerWasm: null },
      },
      archive: null,
      live,
      mentions: new Map(),
    });
    expect(unrecorded).toContain(`The swapper binary each flow runs is ${NOT_YET_RECORDED}.`);
    expect(unrecorded).toContain(`The deposit trigger binary is ${NOT_YET_RECORDED}.`);
  });

  it("links the identities once they are recorded", () => {
    const recorded = renderPage({
      sprint: {
        ...SPRINTS[2],
        contracts: { factory: "C".repeat(56), swapperWasm: hash("1"), triggerWasm: hash("2") },
      },
      archive: null,
      live,
      mentions: new Map(),
    });
    expect(recorded).not.toContain(NOT_YET_RECORDED);
    expect(recorded).toContain(`/contract/${"C".repeat(56)})`);
    expect(recorded).toContain(`/wasm/${hash("1")})`);
    expect(recorded).toContain(`Each deposit trigger runs [WASM`);
    expect(recorded).toContain(`/wasm/${hash("2")})`);
  });

  it("links deliverables that exist in the Sprint 2 layout", () => {
    const marked = renderPage({
      sprint: SPRINTS[2],
      archive: null,
      live,
      mentions: new Map([[hash("b"), ["d1", "d4"]]]),
    });
    const evidence = path.resolve(__dirname, "../../..", SPRINTS[2].evidenceDir);
    const links = [...marked.matchAll(/\]\((\.\.\/deliverables\/d\d\.md)\)/g)].map((m) => m[1]!);
    expect(links).toEqual(["../deliverables/d1.md", "../deliverables/d4.md"]);
    for (const link of links) expect(existsSync(path.join(evidence, link))).toBe(true);
    expect(existsSync(path.join(evidence, "README.md"))).toBe(true);
  });

  it("refuses an archive list", () => {
    expect(() => renderPage({ sprint: SPRINTS[2], archive, live, mentions: new Map() })).toThrow(
      /no archive/,
    );
  });

  it("still refuses a swap that is not XLM → USDC", () => {
    const reversed = flow("cccccccc", hash("e"), hash("f"));
    reversed.swaps[0]!.amountOutStroops = "1000000000";
    expect(() =>
      renderPage({
        sprint: SPRINTS[2],
        archive: null,
        live: { name: live.name, flows: [reversed] },
        mentions: new Map(),
      }),
    ).toThrow(/XLM → USDC/);
  });
});

describe("renderPage, Sprint 1", () => {
  const page = renderPage({ sprint: SPRINTS[1], archive, live, mentions: new Map() });

  it("keeps the archive and live sections and the phase 1 SOW link", () => {
    expect(page).toContain("### Archive (to 16 September)");
    expect(page).toContain("### Live (since 15 September)");
    expect(page).toContain("](../../instawards-phase-1-sow.md)");
    expect(page).toContain("](README.md#how-to-verify-the-router)");
    expect(page).toContain("`pnpm instawards:transactions` from d1/14-swapper-flows.json and");
  });

  it("requires the archive list", () => {
    expect(() =>
      renderPage({ sprint: SPRINTS[1], archive: null, live, mentions: new Map() }),
    ).toThrow(/needs its archive/);
  });

  it("refuses a swap in both lists", () => {
    const dup: FlowList = { name: live.name, flows: [flow("bbbbbbbb", hash("a"), hash("c"))] };
    expect(() =>
      renderPage({ sprint: SPRINTS[1], archive, live: dup, mentions: new Map() }),
    ).toThrow(/in both lists/);
  });
});

describe("units", () => {
  it("prints whole units when exact and all 7 decimals otherwise", () => {
    expect(units("100000000")).toBe("10");
    expect(units("10000001")).toBe("1.0000001");
  });
});

describe("the committed Sprint 1 page", () => {
  // CI does not run `pnpm instawards:transactions --check`, so this rebuilds
  // the page from the same committed snapshots, formats it the same way, and
  // requires the committed file byte for byte.
  it("is what the script renders from the committed snapshots", async () => {
    const evidence = path.resolve(__dirname, "../../..", SPRINTS[1].evidenceDir);
    const out = path.join(evidence, "transactions.md");
    const page = await format(renderSprintPage(SPRINTS[1], evidence), {
      ...(await resolveConfig(out)),
      parser: "markdown",
    });
    expect(page).toBe(readFileSync(out, "utf8"));
  });
});
