import { describe, expect, it } from "vitest";
import { compareQuotes } from "@/lib/swap-payments/compare-quotes";

describe("compareQuotes", () => {
  it.each([
    ["99000000", "99000001", "up", "1"],
    ["99000000", "98000000", "down", "1000000"],
    ["99000000", "99000000", "same", "0"],
    // A small share can round down to nothing.
    ["0", "5", "up", "5"],
    ["5", "0", "down", "5"],
    // Beyond what a JavaScript number holds exactly.
    ["9007199254740993", "9007199254740992", "down", "1"],
    [
      "170141183460469231731687303715884105726",
      "170141183460469231731687303715884105727",
      "up",
      "1",
    ],
  ])("%s then %s: %s by %s", (previous, next, direction, differenceStroops) => {
    expect(compareQuotes(previous, next)).toEqual({ direction, differenceStroops });
  });
});
