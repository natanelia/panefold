import { describe, expect, it } from "vitest";

import { summarizePairedRounds } from "./paired-browser-summary.mts";

describe("summarizePairedRounds", () => {
  it("calculates ratios from unrounded medians", () => {
    const result = summarizePairedRounds(
      [{ round: 1, baseline: [1.2344, 1.2345, 1.2346], candidate: [1.1104, 1.1105, 1.1106] }],
      3,
    );

    expect(result.rounds[0]?.baselineMedianMs).toBe(1.235);
    expect(result.rounds[0]?.candidateMedianMs).toBe(1.111);
    expect(result.rounds[0]?.speedup).toBe(1.112);
    expect(result.validChangeRounds).toBe(1);
    expect(result.validSpeedupRounds).toBe(1);
  });

  it("excludes only ratios whose own denominator is zero", () => {
    const result = summarizePairedRounds(
      [
        { round: 1, baseline: [0, 0, 0], candidate: [2, 2, 2] },
        { round: 2, baseline: [2, 2, 2], candidate: [0, 0, 0] },
        { round: 3, baseline: [0, 0, 0], candidate: [0, 0, 0] },
      ],
      3,
    );

    expect(result.rounds.map(({ changePercent, speedup }) => [changePercent, speedup])).toEqual([
      [null, 0],
      [-100, null],
      [null, null],
    ]);
    expect(result.medianChangePercent).toBe(-100);
    expect(result.medianSpeedup).toBe(0);
    expect(result.validChangeRounds).toBe(1);
    expect(result.validSpeedupRounds).toBe(1);
  });

  it("marks ratios unavailable when finite inputs overflow during division", () => {
    const result = summarizePairedRounds(
      [
        {
          round: 1,
          baseline: [Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE],
          candidate: [Number.MIN_VALUE, Number.MIN_VALUE, Number.MIN_VALUE],
        },
      ],
      3,
    );

    expect(result.rounds[0]?.changePercent).toBe(-100);
    expect(result.rounds[0]?.speedup).toBeNull();
    expect(result.validChangeRounds).toBe(1);
    expect(result.validSpeedupRounds).toBe(0);
    expect(result.medianChangePercent).toBe(-100);
    expect(result.medianSpeedup).toBeNull();
  });

  it("rejects incomplete, negative, and non-finite paired samples", () => {
    expect(() =>
      summarizePairedRounds([{ round: 1, baseline: [1], candidate: [1, 2] }], 2),
    ).toThrow("Invalid paired samples");
    expect(() => summarizePairedRounds([{ round: 1, baseline: [-1], candidate: [1] }], 1)).toThrow(
      "Invalid paired samples",
    );
    expect(() =>
      summarizePairedRounds([{ round: 1, baseline: [Number.NaN], candidate: [1] }], 1),
    ).toThrow("Invalid paired samples");
  });
});
