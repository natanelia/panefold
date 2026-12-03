export interface PairedSampleRound {
  readonly round: number;
  readonly baseline: readonly number[];
  readonly candidate: readonly number[];
}

export interface PairedRoundResult {
  readonly round: number;
  readonly baselineMedianMs: number;
  readonly candidateMedianMs: number;
  readonly changePercent: number | null;
  readonly speedup: number | null;
}

export interface PairedSummary {
  readonly medianChangePercent: number | null;
  readonly medianSpeedup: number | null;
  readonly validChangeRounds: number;
  readonly validSpeedupRounds: number;
  readonly rounds: readonly PairedRoundResult[];
}

/** Summarize paired round medians without allowing zero or invalid samples to poison ratios. */
export function summarizePairedRounds(
  samples: readonly PairedSampleRound[],
  expectedSamples: number,
): PairedSummary {
  if (!Number.isInteger(expectedSamples) || expectedSamples < 1 || samples.length === 0) {
    throw new RangeError("Paired summaries require rounds and a positive sample count");
  }

  const rounds = samples.map(({ round, baseline, candidate }) => {
    if (
      !Number.isInteger(round) ||
      round < 1 ||
      baseline.length !== expectedSamples ||
      candidate.length !== expectedSamples ||
      [...baseline, ...candidate].some((value) => !Number.isFinite(value) || value < 0)
    ) {
      throw new Error("Invalid paired samples for round " + round);
    }

    const baselineMedianMs = medianRaw(baseline);
    const candidateMedianMs = medianRaw(candidate);
    const rawChangePercent =
      baselineMedianMs === 0
        ? null
        : ((candidateMedianMs - baselineMedianMs) / baselineMedianMs) * 100;
    const rawSpeedup =
      candidateMedianMs === 0 ? null : baselineMedianMs / candidateMedianMs;

    return {
      round,
      baselineMedianMs: roundTo(baselineMedianMs),
      candidateMedianMs: roundTo(candidateMedianMs),
      changePercent:
        rawChangePercent === null || !Number.isFinite(rawChangePercent)
          ? null
          : roundTo(rawChangePercent),
      speedup: rawSpeedup === null || !Number.isFinite(rawSpeedup) ? null : roundTo(rawSpeedup),
    };
  });

  const changes = rounds.flatMap((round) =>
    round.changePercent === null ? [] : [round.changePercent],
  );
  const speedups = rounds.flatMap((round) => (round.speedup === null ? [] : [round.speedup]));

  return {
    medianChangePercent: changes.length === 0 ? null : median(changes),
    medianSpeedup: speedups.length === 0 ? null : median(speedups),
    validChangeRounds: changes.length,
    validSpeedupRounds: speedups.length,
    rounds,
  };
}

function median(values: readonly number[]): number {
  return roundTo(medianRaw(values));
}

function medianRaw(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const lower = sorted[middle - (sorted.length % 2 === 0 ? 1 : 0)] ?? 0;
  const upper = sorted[middle] ?? lower;
  return (lower + upper) / 2;
}

function roundTo(value: number): number {
  return Number(value.toFixed(3));
}
