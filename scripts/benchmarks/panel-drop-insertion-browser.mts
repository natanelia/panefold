import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";

const [baselineUrl, candidateUrl] = process.argv.slice(2);
if (baselineUrl === undefined || candidateUrl === undefined) {
  throw new Error(
    "Usage: node scripts/benchmarks/panel-drop-insertion-browser.mts <baseline-url> <candidate-url>",
  );
}

const cpuThrottle = 4;
const pairedRounds = 5;
const samplesPerRound = 5;
const metrics = [
  "pointerDownHandlerMs",
  "pointerDownToFirstDragFrameMs",
  "pointerMoveToInsertionPreviewMs",
] as const;
type Metric = (typeof metrics)[number];
type Variant = "baseline" | "candidate";

interface Environment {
  readonly userAgent: string;
  readonly hardwareConcurrency: number;
  readonly devicePixelRatio: number;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly visibility: string;
}

interface Timings {
  readonly pointerDownHandlerMs: number;
  readonly pointerDownToFirstDragFrameMs: number;
  readonly pointerMoveToInsertionPreviewMs: number;
}

interface Run {
  readonly variant: Variant;
  readonly round: number;
  readonly sample: number;
  readonly environment: Environment;
  readonly timings: Timings;
}

const browser = await chromium.launch({ headless: true });
const runs: Run[] = [];
try {
  for (let round = 1; round <= pairedRounds; round += 1) {
    const order: readonly Variant[] =
      round % 2 === 1 ? ["baseline", "candidate"] : ["candidate", "baseline"];
    for (const variant of order) {
      const url = variant === "baseline" ? baselineUrl : candidateUrl;
      await performInsertionDrag(browser, url, false);
      for (let sample = 1; sample <= samplesPerRound; sample += 1) {
        const result = await performInsertionDrag(browser, url, true);
        runs.push({ variant, round, sample, ...result });
        writeJsonLine({ variant, round, sample, ...result.timings });
      }
    }
  }

  const report = {
    schemaVersion: 1,
    commits: {
      baseline: process.env.PANEFOLD_BASE_SHA ?? "unknown",
      candidate: process.env.PANEFOLD_HEAD_SHA ?? "unknown",
    },
    environment: {
      browser: "Chromium",
      cpuThrottle,
      viewport: { width: 1280, height: 720 },
      warmupDragsPerVariantRound: 1,
      measuredDragsPerVariantRound: samplesPerRound,
      pairedRounds,
      order: "baseline/candidate, candidate/baseline, alternating",
      workload:
        "Drag workspace.ts from the primary group into the inspector tab strip immediately before Source Control; verify the committed order.",
      timingDefinitions: {
        pointerDownHandlerMs: "pointerdown capture to bubble",
        pointerDownToFirstDragFrameMs:
          "pointerdown capture to the first animation frame after drag activation and center/edge plan preparation",
        pointerMoveToInsertionPreviewMs:
          "first trusted pointermove over the selected tab slot to the first visible insertion indicator; excludes Playwright time before that event",
      },
      frameMeasurements:
        "Animation-frame opportunities are proxies, not physical input-to-photon latency.",
      insertionTarget: "tab-insert:inspector-node:1",
      expectedCommittedTabOrder: ["feature-inspector", "notes", "validation"],
    },
    baseline: summarizeRuns(runs.filter((run) => run.variant === "baseline")),
    candidate: summarizeRuns(runs.filter((run) => run.variant === "candidate")),
    paired: Object.fromEntries(
      metrics.map((metric) => [metric, pairedSummary(runs, metric)]),
    ) as Record<Metric, ReturnType<typeof pairedSummary>>,
    runs,
  };

  await mkdir("artifacts", { recursive: true });
  await writeFile(
    "artifacts/panel-drop-insertion-browser.json",
    JSON.stringify(report, null, 2) + "\n",
  );
  writeJsonLine({
    result: "completed",
    artifact: "artifacts/panel-drop-insertion-browser.json",
    baseline: report.baseline,
    candidate: report.candidate,
    paired: report.paired,
  });
} finally {
  await browser.close();
}

async function performInsertionDrag(
  browserInstance: typeof browser,
  baseUrl: string,
  collect: boolean,
): Promise<{ readonly environment: Environment; readonly timings: Timings }> {
  const context = await browserInstance.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const throttle = await context.newCDPSession(page);

  try {
    await throttle.send("Emulation.setCPUThrottlingRate", { rate: cpuThrottle });
    await page.goto(baseUrl + "/?fixture=code", { waitUntil: "domcontentloaded" });

    const sourceTab = page.getByRole("tab", { name: "workspace.ts" });
    const inspector = page.locator('[data-workspace-group="inspector"]');
    const targetTab = inspector.getByRole("tab", { name: "Source Control" });
    const tabList = inspector.getByRole("tablist");
    await sourceTab.waitFor({ state: "visible" });
    await targetTab.waitFor({ state: "visible" });
    await tabList.waitFor({ state: "visible" });

    const sourceRect = await sourceTab.boundingBox();
    const targetRect = await targetTab.boundingBox();
    const stripRect = await tabList.boundingBox();
    if (sourceRect === null || targetRect === null || stripRect === null) {
      throw new Error("The Code workbench insertion fixture is missing a tab or tab strip");
    }

    const targetX = targetRect.x + targetRect.width * 0.25;
    const targetY = targetRect.y + targetRect.height / 2;
    if (
      targetX < stripRect.x ||
      targetX >= stripRect.x + stripRect.width ||
      targetY < stripRect.y ||
      targetY >= stripRect.y + stripRect.height
    ) {
      throw new Error("The selected insertion point is outside the inspector tab strip");
    }

    const initialOrder = await inspector
      .locator('[role="tablist"] [data-workspace-panel-tab]')
      .evaluateAll((tabs) => tabs.map((tab) => (tab as HTMLElement).dataset.workspacePanelTab));
    if (JSON.stringify(initialOrder) !== JSON.stringify(["feature-inspector", "validation"])) {
      throw new Error("The Code workbench inspector tabs are not in the expected initial order");
    }

    if (collect) {
      await page.evaluate(() => {
        const isTabEvent = (event: Event) =>
          event.isTrusted &&
          event.target instanceof Element &&
          event.target.closest("[data-workspace-panel-tab]") !== null;
        let pointerDownStart: number | undefined;
        const root = document.querySelector<HTMLElement>(".pf-workspace");
        if (root === null) throw new Error("The Code workbench root was not mounted");

        document.addEventListener(
          "pointerdown",
          (event) => {
            if (!isTabEvent(event)) return;
            pointerDownStart = performance.now();
            performance.mark("pf-insertion-pointerdown-start");
          },
          true,
        );
        document.addEventListener("pointerdown", (event) => {
          if (!isTabEvent(event) || pointerDownStart === undefined) return;
          performance.measure("pf-insertion-pointerdown-handler", {
            start: pointerDownStart,
            end: performance.now(),
          });
          pointerDownStart = undefined;
        });

        const dragObserver = new MutationObserver(() => {
          if (root.dataset.panelDragState !== "dragging") return;
          dragObserver.disconnect();
          requestAnimationFrame(() => {
            performance.mark("pf-insertion-first-drag-frame");
            performance.measure(
              "pf-insertion-pointerdown-to-first-frame",
              "pf-insertion-pointerdown-start",
              "pf-insertion-first-drag-frame",
            );
          });
        });
        dragObserver.observe(root, {
          attributes: true,
          attributeFilter: ["data-panel-drag-state"],
        });
      });
    }

    await page.mouse.move(
      sourceRect.x + sourceRect.width / 2,
      sourceRect.y + sourceRect.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      sourceRect.x + sourceRect.width / 2 + 8,
      sourceRect.y + sourceRect.height / 2 + 4,
      { steps: 1 },
    );
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLElement>(".pf-workspace")?.dataset.panelDragState === "dragging",
      undefined,
      { timeout: 5_000 },
    );
    if (collect) {
      await page.waitForFunction(
        () =>
          performance.getEntriesByName("pf-insertion-pointerdown-to-first-frame", "measure")
            .length === 1,
        undefined,
        { timeout: 5_000 },
      );
      await page.evaluate(() => {
        const overlay = document.querySelector<HTMLElement>(".pf-panel-drag");
        const indicator = overlay?.querySelector<HTMLElement>(".pf-tab-reorder-indicator");
        if (
          overlay === null ||
          overlay === undefined ||
          indicator === null ||
          indicator === undefined
        ) {
          throw new Error("The insertion drag overlay or indicator was not mounted");
        }
        if (
          overlay.dataset.workspaceDropKind === "tab-insert" &&
          overlay.dataset.workspaceDropTarget === "tab-insert:inspector-node:1"
        ) {
          throw new Error(
            "The inspector insertion target was active before moving into its tab strip",
          );
        }

        const onTargetMove = (event: PointerEvent) => {
          if (!event.isTrusted) return;
          performance.mark("pf-insertion-target-move-start");
          document.removeEventListener("pointermove", onTargetMove, true);
        };
        document.addEventListener("pointermove", onTargetMove, true);

        const observer = new MutationObserver(() => {
          if (
            performance.getEntriesByName("pf-insertion-target-move-start", "mark").length === 0 ||
            overlay.dataset.workspaceDropTarget !== "tab-insert:inspector-node:1" ||
            overlay.dataset.workspaceDropKind !== "tab-insert" ||
            indicator.hidden
          ) {
            return;
          }
          performance.mark("pf-insertion-first-preview");
          performance.measure(
            "pf-insertion-move-to-preview",
            "pf-insertion-target-move-start",
            "pf-insertion-first-preview",
          );
          observer.disconnect();
        });
        observer.observe(indicator, { attributes: true, attributeFilter: ["hidden", "style"] });
        observer.observe(overlay, {
          attributes: true,
          attributeFilter: ["data-workspace-drop-target", "data-workspace-drop-kind"],
        });
      });
    }

    await page.mouse.move(targetX, targetY, { steps: 1 });
    await page.waitForFunction(
      () => {
        const overlay = document.querySelector<HTMLElement>(".pf-panel-drag");
        const indicator = overlay?.querySelector<HTMLElement>(".pf-tab-reorder-indicator");
        return (
          overlay?.dataset.workspaceDropTarget === "tab-insert:inspector-node:1" &&
          overlay.dataset.workspaceDropKind === "tab-insert" &&
          indicator !== null &&
          indicator !== undefined &&
          !indicator.hidden
        );
      },
      undefined,
      { timeout: 5_000 },
    );

    let environment: Environment = {
      userAgent: "",
      hardwareConcurrency: 0,
      devicePixelRatio: 1,
      viewport: { width: 1280, height: 720 },
      visibility: "visible",
    };
    let timings: Timings = {
      pointerDownHandlerMs: 0,
      pointerDownToFirstDragFrameMs: 0,
      pointerMoveToInsertionPreviewMs: 0,
    };

    if (collect) {
      await page.waitForFunction(
        () => performance.getEntriesByName("pf-insertion-move-to-preview", "measure").length === 1,
        undefined,
        { timeout: 5_000 },
      );
      const captured = await page.evaluate(() => ({
        environment: {
          userAgent: navigator.userAgent,
          hardwareConcurrency: navigator.hardwareConcurrency,
          devicePixelRatio,
          viewport: { width: innerWidth, height: innerHeight },
          visibility: document.visibilityState,
        },
        timings: {
          pointerDownHandlerMs: performance.getEntriesByName(
            "pf-insertion-pointerdown-handler",
            "measure",
          )[0]?.duration,
          pointerDownToFirstDragFrameMs: performance.getEntriesByName(
            "pf-insertion-pointerdown-to-first-frame",
            "measure",
          )[0]?.duration,
          pointerMoveToInsertionPreviewMs: performance.getEntriesByName(
            "pf-insertion-move-to-preview",
            "measure",
          )[0]?.duration,
        },
      }));
      if (
        captured.timings.pointerDownHandlerMs === undefined ||
        captured.timings.pointerDownToFirstDragFrameMs === undefined ||
        captured.timings.pointerMoveToInsertionPreviewMs === undefined ||
        !Object.values(captured.timings).every(Number.isFinite)
      ) {
        throw new Error(
          "The insertion benchmark did not capture finite pointer and preview timings",
        );
      }
      environment = captured.environment;
      timings = {
        pointerDownHandlerMs: captured.timings.pointerDownHandlerMs,
        pointerDownToFirstDragFrameMs: captured.timings.pointerDownToFirstDragFrameMs,
        pointerMoveToInsertionPreviewMs: captured.timings.pointerMoveToInsertionPreviewMs,
      };
    }

    await page.mouse.up();
    await page.waitForFunction(
      () => {
        const inspector = document.querySelector<HTMLElement>('[data-workspace-group="inspector"]');
        const tabs = Array.from(
          inspector?.querySelectorAll<HTMLElement>("[role=tablist] [data-workspace-panel-tab]") ??
            [],
        ).map((tab) => tab.dataset.workspacePanelTab);
        return (
          JSON.stringify(tabs) === JSON.stringify(["feature-inspector", "notes", "validation"])
        );
      },
      undefined,
      { timeout: 5_000 },
    );

    if (!collect) {
      environment = await page.evaluate(() => ({
        userAgent: navigator.userAgent,
        hardwareConcurrency: navigator.hardwareConcurrency,
        devicePixelRatio,
        viewport: { width: innerWidth, height: innerHeight },
        visibility: document.visibilityState,
      }));
    }

    return { environment, timings };
  } finally {
    await throttle.detach();
    await context.close();
  }
}

function summarizeRuns(values: readonly Run[]) {
  return Object.fromEntries(
    metrics.map((metric) => [metric, summarize(values.map((run) => run.timings[metric]))]),
  ) as Record<Metric, ReturnType<typeof summarize>>;
}

function pairedSummary(runs: readonly Run[], metric: Metric) {
  const rounds = Array.from({ length: pairedRounds }, (_, index) => {
    const round = index + 1;
    const baseline = runs
      .filter((run) => run.variant === "baseline" && run.round === round)
      .map((run) => run.timings[metric]);
    const candidate = runs
      .filter((run) => run.variant === "candidate" && run.round === round)
      .map((run) => run.timings[metric]);
    if (baseline.length !== samplesPerRound || candidate.length !== samplesPerRound) {
      throw new Error("Missing paired insertion samples for round " + round);
    }

    const baselineMedianMs = percentileRaw(baseline, 0.5);
    const candidateMedianMs = percentileRaw(candidate, 0.5);
    const changePercent =
      baselineMedianMs === 0
        ? null
        : roundTo(((candidateMedianMs - baselineMedianMs) / baselineMedianMs) * 100);
    const speedup =
      candidateMedianMs === 0 ? null : roundTo(baselineMedianMs / candidateMedianMs);

    return {
      round,
      baselineMedianMs: roundTo(baselineMedianMs),
      candidateMedianMs: roundTo(candidateMedianMs),
      changePercent,
      speedup,
    };
  });
  const changes = rounds.flatMap((round) =>
    round.changePercent === null ? [] : [round.changePercent],
  );
  const speedups = rounds.flatMap((round) => (round.speedup === null ? [] : [round.speedup]));

  return {
    medianChangePercent: changes.length === 0 ? null : summarize(changes).median,
    medianSpeedup: speedups.length === 0 ? null : summarize(speedups).median,
    validChangeRounds: changes.length,
    validSpeedupRounds: speedups.length,
    rounds,
  };
}

function summarize(values: readonly number[]) {
  const sorted = [...values].sort((left, right) => left - right);
  const mean = sorted.reduce((sum, value) => sum + value, 0) / Math.max(1, sorted.length);
  return {
    samples: sorted.length,
    minimum: roundTo(sorted[0] ?? 0),
    maximum: roundTo(sorted.at(-1) ?? 0),
    mean: roundTo(mean),
    median: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
  };
}

function percentileRaw(values: readonly number[], quantile: number): number {
  if (values.length === 0) return 0;
  const position = (values.length - 1) * quantile;
  const lowerIndex = Math.floor(position);
  const upperIndex = Math.ceil(position);
  const lower = values[lowerIndex] ?? 0;
  const upper = values[upperIndex] ?? lower;
  return lower + (upper - lower) * (position - lowerIndex);
}

function percentile(values: readonly number[], quantile: number): number {
  if (values.length === 0) return 0;
  const position = (values.length - 1) * quantile;
  const lowerIndex = Math.floor(position);
  const upperIndex = Math.ceil(position);
  const lower = values[lowerIndex] ?? 0;
  const upper = values[upperIndex] ?? lower;
  return roundTo(lower + (upper - lower) * (position - lowerIndex));
}

function roundTo(value: number): number {
  return Number(value.toFixed(3));
}

function writeJsonLine(value: unknown): void {
  process.stdout.write(JSON.stringify(value) + "\n");
}
