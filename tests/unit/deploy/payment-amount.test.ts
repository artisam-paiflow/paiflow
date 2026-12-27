import { describe, expect, it } from "vitest";
import { readPaymentAmount } from "@/components/deploy/payment-amount.utils";
import { tokenAmountToStroops } from "@/lib/flows/schema";

const SHAPE = "Use digits and one decimal point, like 1.5.";
const DECIMALS = "At most 7 decimal places.";

describe("readPaymentAmount", () => {
  it.each([
    ["1,5", SHAPE],
    ["1,000", SHAPE],
    ["1,000.50", SHAPE],
    ["-5", SHAPE],
    ["+5", SHAPE],
    ["1.2.3", SHAPE],
    ["1e3", SHAPE],
    ["0x10", SHAPE],
    ["$5", SHAPE],
    ["5 XLM", SHAPE],
    ["1 000", SHAPE],
    ["1\u00a0000", SHAPE],
    ["\uff15", SHAPE],
    ["abc", SHAPE],
    ["1.12345678", DECIMALS],
    ["1.00000000", DECIMALS],
    ["0.00000001", DECIMALS],
    ["9".repeat(40), "That number is too long."],
  ])("refuses %j with a reason", (text, error) => {
    expect(readPaymentAmount(text)).toEqual({ stroops: null, payable: false, error });
  });

  it.each(["", " ", "."])("does not complain about, or accept, %j", (text) => {
    expect(readPaymentAmount(text)).toEqual({ stroops: null, payable: false, error: null });
  });

  it.each(["0", "0.0", "00", "0.0000000"])("reads %j as zero, which can't be paid", (text) => {
    expect(readPaymentAmount(text)).toEqual({ stroops: "0", payable: false, error: null });
  });

  it.each([
    ["1", "10000000"],
    ["1.5", "15000000"],
    ["0.0000001", "1"],
    ["1.1234567", "11234567"],
    ["1.50", "15000000"],
    ["007", "70000000"],
    ["00.5", "5000000"],
    [".5", "5000000"],
    ["5.", "50000000"],
    [" 5 ", "50000000"],
    ["\t1.5\n", "15000000"],
    // Past 2^53, where a float would lose the last stroop.
    ["9007199254740993.0000001", "90071992547409930000001"],
    ["922337203685.4775807", "9223372036854775807"],
    ["17014118346046923173168730371588.4105727", "170141183460469231731687303715884105727"],
  ])("converts %j to the same stroops as before", (text, stroops) => {
    expect(readPaymentAmount(text)).toEqual({ stroops, payable: true, error: null });
    expect(tokenAmountToStroops(text)).toBe(stroops);
  });

  it("agrees with the previous conversion across generated amounts", () => {
    for (const whole of ["", "0", "00", "1", "09", "10", "123456789", "9".repeat(32)])
      for (const frac of ["", ".", ".0", ".1", ".01", ".10", ".9999999", ".0000001"]) {
        const text = whole + frac;
        if (text === "" || text === ".") continue;
        expect([text, readPaymentAmount(text).stroops]).toEqual([text, tokenAmountToStroops(text)]);
      }
  });
});
