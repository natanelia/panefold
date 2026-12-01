/** Record the semantic campaign only after validating its actual execution and focused suite. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import process from "node:process";

import { REQUIRED_RESULT_SOURCE_PATHS } from "./verify-repository-evidence.mts";

const campaignPath = "artifacts/independent-review-campaign.json";
const suitePath = "artifacts/independent-review-suite.json";
const resultPath = "conformance/results/independent-semantic-oracle-2026-09-27.json";
const expectedSeed = 20_260_812;
const expectedSteps = 10_000;
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function record(value: unknown, label: string): Record<string, unknown> {
  assert.ok(value !== null && typeof value === "object" && !Array.isArray(value), label);
  return value as Record<string, unknown>;
}

function count(value: unknown, label: string): number {
  assert.ok(typeof value === "number" && Number.isSafeInteger(value) && value >= 0, label);
  return value;
}

function number(value: unknown, label: string): number {
  assert.ok(typeof value === "number" && Number.isFinite(value) && value >= 0, label);
  return value;
}

function string(value: unknown, label: string): string {
  assert.ok(typeof value === "string" && value.length > 0, label);
  return value;
}

function array(value: unknown, label: string): readonly unknown[] {
  assert.ok(Array.isArray(value), label);
  return value;
}

async function readReport(path: string) {
  const bytes = await readFile(path);
  const parsed: unknown = JSON.parse(bytes.toString("utf8"));
  return { data: record(parsed, path), sha256: digest(bytes) };
}

const [campaign, suite] = await Promise.all([readReport(campaignPath), readReport(suitePath)]);
assert.equal(campaign.data.schemaVersion, 1);
const report = record(campaign.data.report, "campaign report");
const checks = record(report.checks, "campaign checks");
const implementation = record(report.implementation, "candidate implementation");
const thresholds = record(report.thresholds, "campaign thresholds");
const accepted = count(report.accepted, "accepted");
const rejected = count(report.rejected, "rejected");
const generatedTypes = array(report.generatedCommandTypes, "generated command types");
const missingTypes = array(report.missingCommandTypes, "missing command types");
assert.equal(report.schemaVersion, 1);
assert.equal(report.runner, "panefold-differential-campaign");
assert.equal(report.status, "passed");
assert.equal(report.seed, expectedSeed);
assert.equal(report.completedSteps, expectedSteps);
assert.equal(accepted + rejected, expectedSteps);
assert.equal(report.divergenceCount, 0);
assert.equal(array(report.divergences, "divergences").length, 0);
assert.equal(report.generatorId, "panefold.comprehensive-workspace.v1");
assert.equal(report.randomAlgorithm, "xorshift32");
assert.equal(missingTypes.length, 0);
assert.equal(generatedTypes.length, 36);
assert.equal(new Set(generatedTypes).size, generatedTypes.length);
assert.equal(implementation.reference, "@panefold/kernel.executeCommand");
assert.equal(
  implementation.candidateId,
  "@panefold/kernel-optimized.independent-semantic-reducer.v1",
);
assert.equal(implementation.independentCandidate, true);
assert.equal(report.phaseOneDifferentialEligible, false);
assert.equal(checks.candidateComparisons, expectedSteps);
assert.equal(checks.invariantValidation, "every-attempt");
assert.equal(checks.committedPatchReplay, accepted);
assert.equal(checks.inversePatchReplay, accepted);
assert.equal(checks.optimizedProjectionReplay, accepted);
assert.equal(thresholds.generatedOperationTarget, 10_000_000);
assert.equal(thresholds.generatedOperationTargetMet, false);

const tests = count(suite.data.numTotalTests, "total tests");
const passed = count(suite.data.numPassedTests, "passed tests");
const testFiles = array(suite.data.testResults, "test files");
assert.equal(suite.data.success, true);
assert.equal(suite.data.numFailedTests, 0);
assert.equal(suite.data.numPendingTests, 0);
assert.equal(passed, tests);
assert.ok(passed >= 25, "The complete independent candidate suite must execute");
const requiredFiles = [
  "benchmark.test.ts",
  "differential.test.ts",
  "independent-reducer.test.ts",
  "persistent-bucket-map.test.ts",
  "projection.test.ts",
];
assert.equal(testFiles.length, requiredFiles.length);
const actualFiles = testFiles.map((file) => {
  const result = record(file, "test file");
  assert.equal(result.status, "passed");
  const name = string(result.name, "test file name");
  const match = name.match(/\/packages\/kernel-optimized\/test\/([^/]+)$/u);
  assert.ok(match?.[1], name);
  return match[1];
});
assert.deepEqual([...actualFiles].sort(), [...requiredFiles].sort());
const durationMs = testFiles.reduce<number>((total, file) => {
  const result = record(file, "test file");
  return total + number(result.endTime, "suite end") - number(result.startTime, "suite start");
}, 0);
const sourcePaths = REQUIRED_RESULT_SOURCE_PATHS["independent-semantic-oracle-result"];
assert.ok(sourcePaths, "Missing reviewed semantic source closure");
const sourceDigests = Object.fromEntries(
  await Promise.all(sourcePaths.map(async (path) => [path, digest(await readFile(path))])),
);
const runUrl = process.env.GITHUB_RUN_ID
  ? `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
  : undefined;
const result = {
  schemaVersion: 1,
  kind: "differential-model-result",
  profile: "compact-react-chromium-desktop",
  producedAt: new Date().toISOString(),
  status: "passed-with-thresholds-unmet",
  runner: report.runner,
  commands: {
    prerequisite: "pnpm install --frozen-lockfile && pnpm build:packages",
    build:
      "pnpm exec tsup scripts/run-independent-semantic-campaign.ts --format esm --platform node --target node22 --out-dir artifacts/independent-review-audit --clean",
    campaign:
      "node artifacts/independent-review-audit/run-independent-semantic-campaign.js --seed 20260812 --steps 10000 > artifacts/independent-review-campaign.json",
    suite:
      "VITEST_MAX_WORKERS=1 pnpm exec vitest run packages/kernel-optimized/test/benchmark.test.ts packages/kernel-optimized/test/differential.test.ts packages/kernel-optimized/test/independent-reducer.test.ts packages/kernel-optimized/test/persistent-bucket-map.test.ts packages/kernel-optimized/test/projection.test.ts --reporter=json --outputFile=artifacts/independent-review-suite.json",
  },
  environment: {
    operatingSystem: `${os.type()} ${os.release()} ${os.arch()}`,
    node: process.version,
    pnpm: execFileSync("pnpm", ["--version"], { encoding: "utf8" }).trim(),
    dependencies: "Frozen lockfile installation and workspace package build in the evidence job.",
    vitestMaxWorkers: Number(process.env.VITEST_MAX_WORKERS),
  },
  campaign: {
    seed: expectedSeed,
    generatorId: report.generatorId,
    randomAlgorithm: report.randomAlgorithm,
    randomState: count(report.randomState, "random state"),
    initialHash: string(report.initialHash, "initial hash"),
    completedSteps: expectedSteps,
    accepted,
    rejected,
    missingCommandTypes: missingTypes,
    divergenceCount: report.divergenceCount,
    finalHash: string(report.finalHash, "final hash"),
    generatedCommandTypeCount: generatedTypes.length,
    elapsedMs: number(campaign.data.elapsedMs, "campaign elapsed time"),
  },
  suite: { testFiles: testFiles.length, tests, passed, failed: 0, durationMs },
  checks: {
    curatedCommandDiscriminants: generatedTypes.length,
    candidateComparison:
      "complete accepted and rejected result contract after every generated attempt",
    candidateComparisons: checks.candidateComparisons,
    invariantValidation: checks.invariantValidation,
    committedPatchReplay: checks.committedPatchReplay,
    inversePatchReplay: checks.inversePatchReplay,
    optimizedProjectionReplay: checks.optimizedProjectionReplay,
  },
  implementation: {
    reference: implementation.reference,
    candidateId: implementation.candidateId,
    independentSemanticDecisions: implementation.independentCandidate,
    retainedStatefulOptimization: false,
    phaseOneDifferentialEligible: report.phaseOneDifferentialEligible,
  },
  thresholds,
  sourceDigests,
  limitations: [
    "The correctness-first candidate rebuilds Map and entity-table state for each command; it is an independent semantic oracle, not a retained performance-optimized production kernel.",
    "Ten thousand generated attempts are far below the ten-million stable threshold.",
    "The reproducible evidence runner bundles internal source imports because the independent candidate is intentionally not part of the public package API.",
    "This is correctness evidence from a Linux CI runner; elapsed times are not controlled performance measurements.",
  ],
  rawReports: [
    { path: campaignPath, sha256: campaign.sha256, runUrl, artifact: "preview-executed-evidence" },
    { path: suitePath, sha256: suite.sha256, runUrl, artifact: "preview-executed-evidence" },
  ],
};
await writeFile(resultPath, `${JSON.stringify(result, null, 2)}\n`);
