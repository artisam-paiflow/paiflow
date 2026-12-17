import { describe, expect, it } from "vitest";
import {
  DEFAULT_SPRINT,
  SPRINTS,
  linkFromEvidence,
  parseSprint,
  sprintConfig,
  swapperFlowsListing,
} from "../../../scripts/instawards-sprint";

describe("parseSprint", () => {
  it("defaults to Sprint 1 without the flag", () => {
    expect(DEFAULT_SPRINT).toBe(1);
    expect(parseSprint([])).toBe(1);
    expect(parseSprint(["--check", "--since=2026-09-07"])).toBe(1);
  });

  it("accepts --sprint=1 and --sprint=2", () => {
    expect(parseSprint(["--sprint=1"])).toBe(1);
    expect(parseSprint(["--flows", "--sprint=2"])).toBe(2);
  });

  it.each([["--sprint=3"], ["--sprint=0"], ["--sprint="], ["--sprint"], ["--sprint=2x"]])(
    "rejects %s",
    (flag) => {
      expect(() => parseSprint([flag])).toThrow(/--sprint/);
    },
  );

  it("rejects the flag given twice, even with the same value", () => {
    expect(() => parseSprint(["--sprint=2", "--sprint=2"])).toThrow(/more than once/);
  });

  it("ignores look-alike flags", () => {
    expect(parseSprint(["--sprints=2", "--sprint-2"])).toBe(1);
  });
});

describe("sprint config", () => {
  it("keeps Sprint 1's settings", () => {
    expect(sprintConfig([])).toEqual({
      sprint: 1,
      start: "2026-09-07",
      evidenceDir: "docs/instawards/evidence",
      sowPath: "docs/instawards-phase-1-sow.md",
      archiveFlows: "d1/14-swapper-flows.json",
    });
  });

  it("points Sprint 2 at its own evidence directory and SOW, with no archive", () => {
    const s2 = sprintConfig(["--sprint=2"]);
    expect(s2).toMatchObject({
      sprint: 2,
      evidenceDir: "docs/instawards/sprint-2/evidence",
      sowPath: "docs/instawards-sprint-2-sow.md",
      archiveFlows: null,
    });
    expect(s2.start).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Number.isNaN(new Date(`${s2.start}T00:00:00Z`).getTime())).toBe(false);
  });

  it("links the SOW relative to each evidence directory", () => {
    expect(linkFromEvidence(SPRINTS[1], SPRINTS[1].sowPath)).toBe(
      "../../instawards-phase-1-sow.md",
    );
    expect(linkFromEvidence(SPRINTS[2], SPRINTS[2].sowPath)).toBe(
      "../../../instawards-sprint-2-sow.md",
    );
  });

  it("names where the metrics snapshot's swapper flows are listed", () => {
    expect(swapperFlowsListing(SPRINTS[1])).toBe("listed in d1/14-swapper-flows.json");
    expect(swapperFlowsListing(SPRINTS[2])).toBe("listed by --flows");
  });
});
