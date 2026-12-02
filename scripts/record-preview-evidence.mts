/** Record only freshly executed, successful regression results. Never re-stamp old results. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import process from "node:process";
import { chromium } from "@playwright/test";

interface BrowserAttachment {
  readonly name: string;
  readonly body?: string;
  readonly path?: string;
}

interface BrowserResult {
  readonly status: string;
  readonly attachments: readonly BrowserAttachment[];
}

interface BrowserSpec {
  readonly file: string;
  readonly title: string;
  readonly ok: boolean;
  readonly tests: readonly { readonly results: readonly BrowserResult[] }[];
}

interface BrowserSuite {
  readonly specs?: readonly BrowserSpec[];
  readonly suites?: readonly BrowserSuite[];
}

interface BrowserReport {
  readonly stats: {
    readonly unexpected: number;
    readonly flaky: number;
    readonly skipped: number;
    readonly expected: number;
    readonly startTime: string;
    readonly duration: number;
  };
  readonly errors: readonly unknown[];
  readonly suites: readonly BrowserSuite[];
}

interface UnitFile {
  readonly name: string;
  readonly status: string;
  readonly assertionResults: readonly { readonly status: string }[];
}

interface UnitReport {
  readonly success: boolean;
  readonly numFailedTests: number;
  readonly numPendingTests: number;
  readonly numPassedTests: number;
  readonly numTotalTests: number;
  readonly testResults: readonly UnitFile[];
}

interface InteractionPerformance {
  readonly environment: Readonly<Record<string, unknown>>;
  readonly sampleCount: number;
  readonly rawFrameDeltasMs: readonly number[];
  readonly longTasks: readonly unknown[];
  readonly summary: { readonly p95: number; readonly p99: number };
  readonly baseline: {
    readonly minimumSamples: number;
    readonly frameP95MaximumMs: number;
    readonly frameP99MaximumMs: number;
    readonly longTaskMaximumCount: number;
  };
}

const readJson = async <T,>(path: string): Promise<T> => JSON.parse(await readFile(path, "utf8"));
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const date = "2026-09-26";
const browser = await readJson<BrowserReport>("artifacts/preview-browser.json");
const unit = await readJson<UnitReport>("artifacts/preview-unit.json");
const nodeSmoke = await readJson<unknown>("artifacts/preview-node-smoke.json");
assert.equal(browser.stats.unexpected, 0, "Browser failures cannot become passing evidence");
assert.equal(browser.stats.flaky, 0, "Flaky results need investigation before recording");
assert.equal(browser.stats.skipped, 0, "All reference browser tests must execute");
assert.equal(browser.errors.length, 0);
assert.ok(browser.stats.expected >= 56, "The full preview browser suite must execute");
assert.equal(unit.success, true);
assert.equal(unit.numFailedTests, 0);
assert.equal(unit.numPendingTests, 0);
assert.ok(unit.numPassedTests >= 542, "The full unit suite must execute");
const specs = (suite: BrowserSuite): BrowserSpec[] => [
  ...(suite.specs ?? []),
  ...(suite.suites ?? []).flatMap(specs),
];
const browserSpecs = browser.suites.flatMap(specs);
const performanceTest = browserSpecs.find((spec) => spec.file.endsWith("performance.spec.ts"));
const performanceResult = performanceTest?.tests
  .flatMap((test) => test.results)
  .find((result) => result.status === "passed");
const attachment = performanceResult?.attachments.find(
  (item) => item.name === "interaction-performance.json",
);
assert.ok(attachment, "The measured performance attachment is required");
let attachmentText: string;
if (attachment.body === undefined) {
  assert.ok(attachment.path, "The measured performance attachment requires a file path");
  attachmentText = await readFile(attachment.path, "utf8");
} else {
  attachmentText = Buffer.from(attachment.body, "base64").toString("utf8");
}
const performance: InteractionPerformance = JSON.parse(attachmentText);
assert.ok(performance.sampleCount >= performance.baseline.minimumSamples);
assert.equal(performance.sampleCount, performance.rawFrameDeltasMs.length);
assert.ok(performance.summary.p95 <= performance.baseline.frameP95MaximumMs);
assert.ok(performance.summary.p99 <= performance.baseline.frameP99MaximumMs);
assert.ok(performance.longTasks.length <= performance.baseline.longTaskMaximumCount);
const launched = await chromium.launch();
const browserVersion = launched.version();
await launched.close();
const environment = {
  operatingSystem: `${os.type()} ${os.release()} ${os.arch()}`,
  node: process.version,
  browserVersion,
};
const producedAt = new Date(
  Date.parse(browser.stats.startTime) + browser.stats.duration,
).toISOString();
const runUrl = process.env.GITHUB_RUN_ID
  ? `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
  : undefined;
const rawReport = async (path: string) => ({
  path,
  sha256: digest(await readFile(path)),
  runUrl,
  artifact: "preview-executed-evidence",
});
// Historical result files remain immutable. Translate only the four reviewed
// source paths that were renamed during the TypeScript migration, then hash
// the actual current files after successful execution.
const migratedSourcePaths: Readonly<Record<string, string>> = Object.freeze({
  "scripts/performance-smoke.mjs": "scripts/performance-smoke.mts",
  "scripts/protocol-coverage-lib.mjs": "scripts/protocol-coverage-lib.mts",
  "scripts/run-protocol-coverage.mjs": "scripts/run-protocol-coverage.mts",
  "scripts/verify-protocol-coverage.mjs": "scripts/verify-protocol-coverage.mts",
  "scripts/verify-protocol-coverage.d.mts": "scripts/verify-protocol-coverage.mts",
  "scripts/protocol-coverage-lib.d.mts": "scripts/protocol-coverage-lib.mts",
});
const sourceDigests = async (name: string) => {
  const previous = await readJson<{ readonly sourceDigests: Readonly<Record<string, string>> }>(
    `conformance/results/${name}-2026-08-14.json`,
  );
  const paths = new Set([
    ...Object.keys(previous.sourceDigests).map((path) => migratedSourcePaths[path] ?? path),
    "package.json",
    "pnpm-lock.yaml",
    "vitest.config.ts",
    "scripts/record-preview-evidence.mts",
    "apps/demo/src/mobile.css",
    "apps/demo/src/TouchPlayground.tsx",
    "apps/demo/src/TouchButton.tsx",
    "packages/react/src/floating-surface.tsx",
    "packages/react/src/pointer-interruption.ts",
    "packages/react/src/keyboard-policy.ts",
    "packages/react/test/keyboard-policy.test.ts",
    "packages/react/src/client-coordinates.ts",
    "packages/react/src/resize-preview.ts",
    "packages/geometry/src/allocate-axis.ts",
    "packages/geometry/src/resize-axis.ts",
    "packages/geometry/src/solve-layout.ts",
    "packages/geometry/src/types.ts",
    "packages/geometry/src/index.ts",
    "packages/geometry/test/bounded-waterfill.test.ts",
    "packages/geometry/test/bounded-rounding.test.ts",
    "packages/geometry/test/rounding-compatibility.test.ts",
    "packages/geometry/test/reference/allocate-axis.ts",
    "packages/geometry/test/resize-axis.test.ts",
    "packages/model/src/split-weights.ts",
    "packages/model/src/layout.ts",
    "packages/model/src/json.ts",
    "packages/model/src/index.ts",
    "packages/model/test/layout.test.ts",
    "packages/model/test/panel-input.test.ts",
    "packages/runtime/src/actions.ts",
    "packages/runtime/src/workspace.ts",
    "packages/runtime/src/index.ts",
    "packages/runtime/test/actions.test.ts",
    "packages/runtime/test/actions-review.test.ts",
    "packages/runtime/test/plans-review.test.ts",
    "packages/react/package.json",
    "packages/react/src/adapter.ts",
    "packages/react/src/runtime-context.tsx",
    "packages/react/src/types.ts",
    "packages/react/test/model-hooks.test.tsx",
    "packages/react/test/runtime-context.test.tsx",
    "packages/react/test/workspace-api.test.tsx",
    "packages/react/test/workspace-activity.test.tsx",
    "site-e2e/developer-docs.spec.ts",
    "packages/react/test/constrained-resize.test.tsx",
    "packages/react/test/resize-policy.test.tsx",
    "packages/react/test/splitter-interruption.test.tsx",
    "packages/react/test/splitter-disabled.test.tsx",
    "packages/react/test/floating-interruption.test.tsx",
    "packages/react/test/client-coordinates.test.ts",
    "e2e/scaled-coordinates.spec.ts",
    "e2e/deferred-resize.spec.ts",
    "e2e/splitter-accessibility.spec.ts",
    "e2e/splitter-disabled.spec.ts",
    "e2e/interrupted-gestures.spec.ts",
    "packages/react/src/move-destination-controls.tsx",
    "packages/react/src/messages.ts",
    "packages/react/src/index.ts",
    "packages/react/src/model.tsx",
    "packages/react/src/model-adapter.ts",
    "packages/react/src/record.ts",
    "packages/react/test/model-adapter.test.ts",
    "packages/react/test/record.test.ts",
    "packages/react/test/model-surface.test.tsx",
    "packages/react/test/model-fixture.ts",
    "apps/demo/src/docs-starter.tsx",
    "apps/demo/src/docs-starter.test.ts",
    "apps/demo/src/playground-model.ts",
    "apps/demo/src/playground-model.test.ts",
    "apps/demo/src/playground-session.ts",
    "apps/demo/src/touch-playground.css",
    "apps/demo/src/touch-floating.css",
    "packages/react/test/floating-input.test.tsx",
    "e2e/native-touch-audit.ts",
    "apps/demo/src/main.tsx",
    "e2e/touch-playground-ux.spec.ts",
    "e2e/touch-playground-operations.spec.ts",
    "e2e/code-workbench-cases.ts",
    "packages/react/test/touch-drop-policy.test.ts",
    "apps/demo/src/responsive-layout.ts",
    "apps/demo/src/use-touch-workbench.ts",
    "packages/react/src/styles.css",
    "e2e/mobile-playground.spec.ts",
    "e2e/touch-layout.spec.ts",
    "e2e/touch-helpers.ts",
    "packages/react/src/drop-preview.ts",
    "packages/react/src/drop-modifiers.ts",
    "packages/react/src/tab-insertion.ts",
    "packages/react/src/deferred-tab-drop.ts",
    "e2e/starter-tab-insertion.spec.ts",
    "packages/react/test/drag-parity.test.ts",
    "packages/react/test/tab-insertion.test.ts",
    "e2e/drag-parity.spec.ts",
    "packages/react/src/drop-target.ts",
    "packages/react/test/drop-preview.test.ts",
    "packages/react/test/drop-target.test.ts",
    "packages/ecosystem/src/boundary.ts",
    "packages/ecosystem/src/panel-context.ts",
    "packages/ecosystem/src/index.ts",
    "packages/ecosystem/test/panel-context.test.ts",
    "packages/react/src/panel-context.ts",
    "packages/react/test/panel-context.test.tsx",
    "apps/demo/src/linked-panels.tsx",
    "e2e/linked-panels.spec.ts",
  ]);
  return Object.fromEntries(
    await Promise.all([...paths].sort().map(async (path) => [path, digest(await readFile(path))])),
  );
};
const limits = [
  "One automated Linux GitHub Actions run, not a stable browser or physical-device matrix.",
  "Emulated touch, automated axe, forced colors, and keyboard tests do not establish manual accessibility certification.",
  "The performance fixture measures splitter frames, not panel-drag latency or physical 60 Hz/120 Hz guarantees.",
  "Raw reports are also retained in the workflow artifact; artifact retention is 30 days.",
];
const write = async (name: string, result: unknown) =>
  writeFile(`conformance/results/${name}-${date}.json`, `${JSON.stringify(result, null, 2)}\n`);
await write("chromium-reference", {
  schemaVersion: 1,
  kind: "browser-profile-result",
  profile: "compact-react-chromium-desktop",
  producedAt,
  status: "passed",
  runner: "Playwright",
  command: "pnpm exec playwright test --reporter=json",
  project: "chromium",
  environment,
  summary: {
    tests: browser.stats.expected,
    passed: browser.stats.expected,
    skipped: browser.stats.skipped,
    failed: browser.stats.unexpected,
    durationMs: browser.stats.duration,
  },
  tests: browserSpecs.map((spec) => ({ file: spec.file, title: spec.title, ok: spec.ok })),
  rawReport: await rawReport("artifacts/preview-browser.json"),
  sourceDigests: await sourceDigests("chromium-reference"),
  limitations: limits,
});
await write("interaction-performance", {
  ...performance,
  producedAt,
  environment: { ...performance.environment, ...environment },
  nodeSmoke,
  rawReport: await rawReport("artifacts/preview-browser.json"),
  sourceDigests: await sourceDigests("interaction-performance"),
  limitations: limits,
});
const focusedResults = unit.testResults.filter((result) =>
  /\/packages\/(?:protocol|protocol-xstate|motion)\/test\//u.test(result.name),
);
const reactResults = unit.testResults.filter((result) =>
  result.name.includes("/packages/react/test/"),
);
const countPassed = (results: readonly UnitFile[]) =>
  results.flatMap((result) => result.assertionResults).filter((item) => item.status === "passed")
    .length;
await write("protocol-motion", {
  schemaVersion: 1,
  kind: "protocol-motion-result",
  profile: "compact-react-chromium-desktop",
  producedAt,
  status: "passed",
  runner: "Vitest",
  command: "pnpm exec vitest run --reporter=json --outputFile=artifacts/preview-unit.json",
  environment,
  summary: {
    tests: unit.numTotalTests,
    passed: unit.numPassedTests,
    failed: unit.numFailedTests,
    files: unit.testResults.length,
    protocolMotionTestFiles: focusedResults.length,
    protocolMotionTests: countPassed(focusedResults),
    protocolMotionPassed: countPassed(focusedResults),
    reactIntegrationTestFiles: reactResults.length,
    reactIntegrationTests: countPassed(reactResults),
    reactIntegrationPassed: countPassed(reactResults),
  },
  tests: unit.testResults.map((result) => ({
    file: result.name.replace(`${process.cwd()}/`, ""),
    status: result.status,
    passed: result.assertionResults.filter((item) => item.status === "passed").length,
  })),
  rawReport: await rawReport("artifacts/preview-unit.json"),
  sourceDigests: await sourceDigests("protocol-motion"),
  limitations: [
    "Deterministic clocks, fake motion drivers, and jsdom do not establish browser or physical-system behavior.",
    "This run includes the full unit suite, not only the protocol and motion subset.",
    ...limits,
  ],
});

// Keep the published counts bound to the newly executed results.
const docsPath = "docs/CONFORMANCE.md";
const docs = await readFile(docsPath, "utf8");
const updatedDocs = docs
  .replace(
    /The checked-in result records\s+\d+\/\d+ passing\s+browser tasks/u,
    `The checked-in result records ${browser.stats.expected}/${browser.stats.expected} passing browser tasks`,
  )
  .replace(
    /Protocol\/motion validation passed\s+\d+\/\d+ focused tests plus\s+\d+\/\d+ React integration tests/u,
    `Protocol/motion validation passed ${countPassed(focusedResults)}/${countPassed(focusedResults)} focused tests plus ${countPassed(reactResults)}/${countPassed(reactResults)} React integration tests`,
  );
assert.match(updatedDocs, /The checked-in result records\s+\d+\/\d+ passing\s+browser tasks/u);
const currentDocs = updatedDocs.replace(
  /- The local automated interaction capture[\s\S]*?(?=\n\n## Hard release gates)/u,
  "- The Linux Chromium interaction capture records raw frame deltas, long tasks, and the paired " +
    "Node smoke measurements in `conformance/results/interaction-performance-2026-09-26.json`. " +
    "These are experimental regression guards, not physical performance certification.",
);
await writeFile(docsPath, currentDocs);
