import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { generateConformanceReport } from "../packages/conformance/dist/index.js";
import { WORKSPACE_COMMAND_TYPES } from "../packages/model/dist/index.js";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const traceStatuses = ["verified", "unresolved", "blocked", "not-applicable"] as const;
const verificationClasses = [
  "code-verifiable",
  "environment-verifiable",
  "manual-external",
  "future-scope",
] as const;

const resultEvidenceIds = {
  chromium: "chromium-reference-result",
  framework: "framework-contract-result",
  protocolMotion: "protocol-motion-result",
  protocolCoverage: "protocol-state-machine-coverage-result",
};

const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, "utf8"));

type TraceStatus = (typeof traceStatuses)[number];
type VerificationClass = (typeof verificationClasses)[number];
type TraceCounts = Record<TraceStatus, number>;

function includesLiteral<T>(values: readonly T[], value: unknown): value is T {
  return values.some((candidate) => candidate === value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new TypeError(`${label} must be a JSON object.`);
  return value;
}

function requireArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new TypeError(`${label} must be a JSON array.`);
  return value;
}

function requireInteger(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${label} must be a non-negative safe integer.`);
  }
  return value;
}

function emptyCounts(): TraceCounts {
  return {
    verified: 0,
    unresolved: 0,
    blocked: 0,
    "not-applicable": 0,
  };
}

function collectTraceClaims(traceDocument: unknown) {
  const traces = requireArray(requireRecord(traceDocument, "traces document").traces, "traces");
  const totals = emptyCounts();
  const byClass: Record<VerificationClass, TraceCounts> = {
    "code-verifiable": emptyCounts(),
    "environment-verifiable": emptyCounts(),
    "manual-external": emptyCounts(),
    "future-scope": emptyCounts(),
  };

  traces.forEach((candidate, index) => {
    const trace = requireRecord(candidate, `traces[${String(index)}]`);
    const status = trace.status;
    const verificationClass = trace.verificationClass;
    if (!includesLiteral(traceStatuses, status)) {
      throw new TypeError(`traces[${String(index)}].status is not recognized.`);
    }
    if (!includesLiteral(verificationClasses, verificationClass)) {
      throw new TypeError(`traces[${String(index)}].verificationClass is not recognized.`);
    }
    totals[status] += 1;
    byClass[verificationClass][status] += 1;
  });

  return { cells: traces.length, totals, byClass };
}

function repositoryPathFromUri(uri: unknown, evidenceId: string): string {
  const prefix = "repo://";
  if (typeof uri !== "string" || !uri.startsWith(prefix)) {
    throw new TypeError(`${evidenceId} must identify a repository-local result.`);
  }
  const path = resolve(repositoryRoot, uri.slice(prefix.length));
  const pathFromRoot = relative(repositoryRoot, path);
  if (pathFromRoot === ".." || pathFromRoot.startsWith(`..${sep}`) || isAbsolute(pathFromRoot)) {
    throw new TypeError(`${evidenceId} result path escapes the repository.`);
  }
  return path;
}

async function readEvidenceResult(evidenceDocument: unknown, evidenceId: string) {
  const evidence = requireArray(
    requireRecord(evidenceDocument, "evidence document").evidence,
    "evidence",
  );
  const matches = evidence.filter(
    (candidate) => isRecord(candidate) && candidate.id === evidenceId,
  );
  if (matches.length !== 1) {
    throw new TypeError(`${evidenceId} must occur exactly once in conformance/evidence.json.`);
  }
  const record = requireRecord(matches[0], `${evidenceId} evidence record`);
  if (record.status !== "verified" || record.artifactRole !== "result") {
    throw new TypeError(`${evidenceId} must be a verified result record.`);
  }
  return requireRecord(
    await readJson(repositoryPathFromUri(record.uri, evidenceId)),
    `${evidenceId} result`,
  );
}

function captureSingle(
  markdown: string,
  pattern: RegExp,
  label: string,
  failures: string[],
): number[] | undefined {
  const matches = [...markdown.matchAll(pattern)];
  if (matches.length !== 1) {
    failures.push(
      `Documentation claim drift for ${label}: expected exactly one recognizable claim, found ${String(matches.length)}.`,
    );
    return undefined;
  }
  const match = matches[0];
  if (match === undefined) return undefined;
  return match.slice(1).map((value) => Number(value.replaceAll(",", "")));
}

function compareClaim(
  actual: readonly number[] | undefined,
  expected: readonly number[],
  label: string,
  failures: string[],
): void {
  if (actual === undefined) return;
  if (
    actual.length !== expected.length ||
    actual.some((value, index) => value !== expected[index])
  ) {
    failures.push(
      `Documentation claim drift for ${label}: expected ${expected.join("/")}, received ${actual.join("/")}.`,
    );
  }
}

function taxonomyPattern(label: string): RegExp {
  return new RegExp(
    String.raw`^\|\s*${label}\s*\|[^\n]*\|\s*(\d+) verified,\s*(\d+) unresolved,\s*(\d+) blocked,\s*(\d+) N\/A\s*\|$`,
    "gim",
  );
}

interface PublishedClaims {
  readonly traces: ReturnType<typeof collectTraceClaims>;
  readonly aggregate: { readonly blocked: number; readonly unresolved: number };
  readonly results: {
    readonly chromium: { readonly passed: number; readonly tests: number };
    readonly framework: { readonly passed: number; readonly tests: number };
    readonly protocolMotion: {
      readonly protocolMotionPassed: number;
      readonly protocolMotionTests: number;
      readonly reactIntegrationPassed: number;
      readonly reactIntegrationTests: number;
    };
    readonly protocolCoverage: {
      readonly reachableStates: number;
      readonly documentedStates: number;
      readonly coveredTransitions: number;
      readonly documentedTransitions: number;
      readonly coveredGuardPasses: number;
      readonly coveredGuardRejections: number;
      readonly guardedTransitions: number;
      readonly coveredObligations: number;
      readonly obligations: number;
      readonly exploredSnapshots: number;
      readonly impossibleEventChecks: number;
      readonly uniqueTimeoutScenarios: number;
      readonly deadlinesScheduled: number;
      readonly deadlinesFired: number;
      readonly deadlinesCancelled: number;
    };
  };
}

function validatePublishedClaims(markdown: string, claims: PublishedClaims): string[] {
  const failures: string[] = [];
  const traceTotals = captureSingle(
    markdown,
    /the\s+(\d+)\s+trace cells currently\s+contain\s+(\d+) verified,\s+(\d+) unresolved,\s+(\d+) blocked,\s+and\s+(\d+) not applicable results/gi,
    "trace totals",
    failures,
  );
  compareClaim(
    traceTotals,
    [
      claims.traces.cells,
      claims.traces.totals.verified,
      claims.traces.totals.unresolved,
      claims.traces.totals.blocked,
      claims.traces.totals["not-applicable"],
    ],
    "trace totals",
    failures,
  );

  const aggregate = captureSingle(
    markdown,
    /aggregate validator report(?:, which)? currently\s+contains\s+(\d+) blocked issues and\s+(\d+) unresolved issues/gi,
    "aggregate validator totals",
    failures,
  );
  compareClaim(
    aggregate,
    [claims.aggregate.blocked, claims.aggregate.unresolved],
    "aggregate validator totals",
    failures,
  );

  const taxonomyLabels = {
    "code-verifiable": "A — code-verifiable",
    "environment-verifiable": "B — environment-verifiable",
    "manual-external": "C — manual/external",
    "future-scope": "D — future scope",
  };
  verificationClasses.forEach((verificationClass) => {
    const counts = claims.traces.byClass[verificationClass];
    const label = taxonomyLabels[verificationClass];
    compareClaim(
      captureSingle(markdown, taxonomyPattern(label), `${label} taxonomy`, failures),
      [counts.verified, counts.unresolved, counts.blocked, counts["not-applicable"]],
      `${label} taxonomy`,
      failures,
    );
  });

  compareClaim(
    captureSingle(
      markdown,
      /checked-in result records\s+(\d+)\/(\d+) passing\s+browser tasks/gi,
      "Chromium result",
      failures,
    ),
    [claims.results.chromium.passed, claims.results.chromium.tests],
    "Chromium result",
    failures,
  );
  compareClaim(
    captureSingle(
      markdown,
      /framework JSDOM contract passed\s+(\d+)\/(\d+) tests/gi,
      "framework result",
      failures,
    ),
    [claims.results.framework.passed, claims.results.framework.tests],
    "framework result",
    failures,
  );
  const protocolMotion = captureSingle(
    markdown,
    /Protocol\/motion validation passed\s+(\d+)\/(\d+) focused tests plus\s+(\d+)\/(\d+) React integration tests/gi,
    "protocol/motion result",
    failures,
  );
  compareClaim(
    protocolMotion,
    [
      claims.results.protocolMotion.protocolMotionPassed,
      claims.results.protocolMotion.protocolMotionTests,
      claims.results.protocolMotion.reactIntegrationPassed,
      claims.results.protocolMotion.reactIntegrationTests,
    ],
    "protocol/motion result",
    failures,
  );
  const protocolCoverage = captureSingle(
    markdown,
    /compact headless protocol result[\s\S]*?(\d+)\/(\d+) states,\s+(\d+)\/(\d+) transition branches, both outcomes for\s+(\d+)\/(\d+) guarded branches, and\s+(\d+)\/(\d+)[\s\S]*?obligations\. Its bounded\s+traversal explored\s+([\d,]+) snapshots and\s+([\d,]+) impossible-event cases\. Across\s+(\d+) phase-specific[\s\S]*?performs\s+(\d+) literal schedules:\s+(\d+) firings[\s\S]*?plus\s+(\d+) cancelled twins/gi,
    "protocol coverage result",
    failures,
  );
  compareClaim(
    protocolCoverage,
    [
      claims.results.protocolCoverage.reachableStates,
      claims.results.protocolCoverage.documentedStates,
      claims.results.protocolCoverage.coveredTransitions,
      claims.results.protocolCoverage.documentedTransitions,
      claims.results.protocolCoverage.coveredGuardPasses,
      claims.results.protocolCoverage.guardedTransitions,
      claims.results.protocolCoverage.coveredObligations,
      claims.results.protocolCoverage.obligations,
      claims.results.protocolCoverage.exploredSnapshots,
      claims.results.protocolCoverage.impossibleEventChecks,
      claims.results.protocolCoverage.uniqueTimeoutScenarios,
      claims.results.protocolCoverage.deadlinesScheduled,
      claims.results.protocolCoverage.deadlinesFired,
      claims.results.protocolCoverage.deadlinesCancelled,
    ],
    "protocol coverage result",
    failures,
  );
  return failures;
}

function parseDocumentArgument(arguments_: readonly string[]): string {
  if (arguments_.length === 0) return resolve(repositoryRoot, "docs/CONFORMANCE.md");
  if (arguments_.length === 2 && arguments_[0] === "--document" && arguments_[1] !== undefined) {
    return resolve(process.cwd(), arguments_[1]);
  }
  throw new TypeError("Usage: node scripts/check-docs-claims.mts [--document <path>]");
}

async function main() {
  const documentPath = parseDocumentArgument(process.argv.slice(2));
  const [
    markdown,
    manifest,
    commandDocument,
    capabilityDocument,
    evidenceDocument,
    requirementDocument,
    traceDocument,
    gateDocument,
  ] = await Promise.all([
    readFile(documentPath, "utf8"),
    readJson(resolve(repositoryRoot, "conformance/manifest.json")),
    readJson(resolve(repositoryRoot, "conformance/commands.json")),
    readJson(resolve(repositoryRoot, "conformance/capabilities.json")),
    readJson(resolve(repositoryRoot, "conformance/evidence.json")),
    readJson(resolve(repositoryRoot, "conformance/requirements.json")),
    readJson(resolve(repositoryRoot, "conformance/traces.json")),
    readJson(resolve(repositoryRoot, "conformance/gates.json")),
  ]);

  const report = generateConformanceReport({
    generatedAt: "2026-08-12T00:00:00Z",
    manifest,
    authoritativeCommandTypes: WORKSPACE_COMMAND_TYPES,
    commandRegistry: requireArray(
      requireRecord(commandDocument, "commands document").commands,
      "commands",
    ),
    capabilities: requireArray(
      requireRecord(capabilityDocument, "capabilities document").capabilities,
      "capabilities",
    ),
    evidence: requireArray(
      requireRecord(evidenceDocument, "evidence document").evidence,
      "evidence",
    ),
    requirements: requireArray(
      requireRecord(requirementDocument, "requirements document").requirements,
      "requirements",
    ),
    traces: requireArray(requireRecord(traceDocument, "traces document").traces, "traces"),
    hardGates: requireArray(
      requireRecord(gateDocument, "hardGates document").hardGates,
      "hardGates",
    ),
  });
  const [chromium, framework, protocolMotion, protocolCoverage] = await Promise.all([
    readEvidenceResult(evidenceDocument, resultEvidenceIds.chromium),
    readEvidenceResult(evidenceDocument, resultEvidenceIds.framework),
    readEvidenceResult(evidenceDocument, resultEvidenceIds.protocolMotion),
    readEvidenceResult(evidenceDocument, resultEvidenceIds.protocolCoverage),
  ]);
  const chromiumSummary = requireRecord(chromium.summary, "Chromium summary");
  const frameworkSummary = requireRecord(framework.summary, "framework summary");
  const protocolMotionSummary = requireRecord(protocolMotion.summary, "protocol/motion summary");
  const protocolCoverageTotals = requireRecord(protocolCoverage.totals, "protocol coverage totals");
  const claims = {
    traces: collectTraceClaims(traceDocument),
    aggregate: {
      blocked: requireInteger(report.summary.blocked, "aggregate blocked count"),
      unresolved: requireInteger(report.summary.unresolved, "aggregate unresolved count"),
    },
    results: {
      chromium: {
        passed: requireInteger(chromiumSummary.passed, "Chromium passed count"),
        tests: requireInteger(chromiumSummary.tests, "Chromium test count"),
      },
      framework: {
        passed: requireInteger(frameworkSummary.passed, "framework passed count"),
        tests: requireInteger(frameworkSummary.tests, "framework test count"),
      },
      protocolMotion: {
        protocolMotionPassed: requireInteger(
          protocolMotionSummary.protocolMotionPassed,
          "protocol/motion passed count",
        ),
        protocolMotionTests: requireInteger(
          protocolMotionSummary.protocolMotionTests,
          "protocol/motion test count",
        ),
        reactIntegrationPassed: requireInteger(
          protocolMotionSummary.reactIntegrationPassed,
          "React integration passed count",
        ),
        reactIntegrationTests: requireInteger(
          protocolMotionSummary.reactIntegrationTests,
          "React integration test count",
        ),
      },
      protocolCoverage: {
        reachableStates: requireInteger(
          protocolCoverageTotals.reachableStates,
          "protocol coverage reachable-state count",
        ),
        documentedStates: requireInteger(
          protocolCoverageTotals.documentedStates,
          "protocol coverage documented-state count",
        ),
        coveredTransitions: requireInteger(
          protocolCoverageTotals.coveredTransitions,
          "protocol coverage covered-transition count",
        ),
        documentedTransitions: requireInteger(
          protocolCoverageTotals.documentedTransitions,
          "protocol coverage documented-transition count",
        ),
        coveredGuardPasses: requireInteger(
          protocolCoverageTotals.coveredGuardPasses,
          "protocol coverage guard-pass count",
        ),
        coveredGuardRejections: requireInteger(
          protocolCoverageTotals.coveredGuardRejections,
          "protocol coverage guard-rejection count",
        ),
        guardedTransitions: requireInteger(
          protocolCoverageTotals.guardedTransitions,
          "protocol coverage guarded-transition count",
        ),
        coveredObligations: requireInteger(
          protocolCoverageTotals.coveredObligations,
          "protocol coverage covered-obligation count",
        ),
        obligations: requireInteger(
          protocolCoverageTotals.obligations,
          "protocol coverage obligation count",
        ),
        exploredSnapshots: requireInteger(
          protocolCoverageTotals.exploredSnapshots,
          "protocol coverage explored-snapshot count",
        ),
        impossibleEventChecks: requireInteger(
          protocolCoverageTotals.impossibleEventChecks,
          "protocol coverage impossible-event count",
        ),
        uniqueTimeoutScenarios: requireInteger(
          protocolCoverageTotals.uniqueTimeoutScenarios,
          "protocol coverage timeout-scenario count",
        ),
        deadlinesScheduled: requireInteger(
          protocolCoverageTotals.deadlinesScheduled,
          "protocol coverage scheduled-deadline count",
        ),
        deadlinesFired: requireInteger(
          protocolCoverageTotals.deadlinesFired,
          "protocol coverage fired-deadline count",
        ),
        deadlinesCancelled: requireInteger(
          protocolCoverageTotals.deadlinesCancelled,
          "protocol coverage cancelled-deadline count",
        ),
      },
    },
  };

  const failures = validatePublishedClaims(markdown, claims);
  if (failures.length > 0) {
    failures.forEach((failure) => process.stderr.write(`${failure}\n`));
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `Documentation claims match ${String(claims.traces.cells)} trace cells, aggregate report totals, and checked-in execution results.\n`,
  );
}

await main();
