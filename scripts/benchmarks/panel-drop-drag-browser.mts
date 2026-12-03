import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";

const [baselineUrl, candidateUrl] = process.argv.slice(2);
if (baselineUrl === undefined || candidateUrl === undefined) {
  throw new Error(
    "Usage: node scripts/benchmarks/panel-drop-drag-browser.mts <baseline-url> <candidate-url>",
  );
}

const cpuThrottle = 4;
const pairedRounds = 5;
const samplesPerRound = 5;
const metrics = [
  "pointerDownHandlerMs",
  "pointerDownToFirstDragFrameMs",
  "pointerMoveToPreviewMs",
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
  readonly pointerMoveToPreviewMs: number;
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
      await performDrag(browser, url, false);

      for (let sample = 1; sample <= samplesPerRound; sample += 1) {
        const result = await performDrag(browser, url, true);
        runs.push({
          variant,
          round,
          sample,
          environment: result.environment,
          timings: result.timings,
        });
        writeJsonLine({
          variant,
          round,
          sample,
          pointerDownHandlerMs: result.timings.pointerDownHandlerMs,
          pointerDownToFirstDragFrameMs: result.timings.pointerDownToFirstDragFrameMs,
          pointerMoveToPreviewMs: result.timings.pointerMoveToPreviewMs,
        });
      }
    }
  }

  const report = {
    schemaVersion: 2,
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
      timingDefinitions: {
        pointerDownHandlerMs: "pointerdown capture to bubble",
        pointerDownToFirstDragFrameMs:
          "pointerdown capture to the first animation frame after drag activation and any plan preparation",
        pointerMoveToPreviewMs:
          "first trusted pointermove over the target to the first edge preview mutation; excludes Playwright time before that event",
      },
      pairedRounds,
      order: "baseline/candidate, candidate/baseline, alternating",
      workload:
        "Drag workspace.ts from the primary group to the inspector group's inline-end edge; verify the tab moves into a newly created group.",
    },
    baseline: summarizeRuns(runs.filter((run) => run.variant === "baseline")),
    candidate: summarizeRuns(runs.filter((run) => run.variant === "candidate")),
    paired: Object.fromEntries(
      metrics.map((metric) => [metric, pairedSummary(runs, metric)]),
    ) as Record<Metric, ReturnType<typeof pairedSummary>>,
    runs,
  };

  await mkdir("artifacts", { recursive: true });
  await writeFile("artifacts/panel-drop-drag-browser.json", JSON.stringify(report, null, 2) + "\n");
  writeJsonLine({
    result: "completed",
    artifact: "artifacts/panel-drop-drag-browser.json",
    baseline: report.baseline,
    candidate: report.candidate,
    paired: report.paired,
  });
} finally {
  await browser.close();
}

async function performDrag(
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
    const targetGroup = page.locator('[data-workspace-group="inspector"]');
    await sourceTab.waitFor({ state: "visible" });
    await targetGroup.waitFor({ state: "visible" });

    const sourceRect = await sourceTab.boundingBox();
    const sourcePanelKey = await sourceTab.getAttribute("data-workspace-panel-tab");
    const targetRect = await targetGroup.boundingBox();
    if (sourceRect === null || sourcePanelKey === null || targetRect === null) {
      throw new Error("The Code workbench drag fixture is missing its source tab identity or target group");
    }
    const initialGroupCount = await page.locator("[data-workspace-group]").count();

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
            performance.mark("pf-drag-pointerdown-start");
          },
          true,
        );
        document.addEventListener("pointerdown", (event) => {
          if (!isTabEvent(event) || pointerDownStart === undefined) return;
          performance.measure("pf-drag-pointerdown-handler", {
            start: pointerDownStart,
            end: performance.now(),
          });
          pointerDownStart = undefined;
        });

        const observer = new MutationObserver(() => {
          if (root.dataset.panelDragState !== "dragging") return;
          observer.disconnect();
          requestAnimationFrame(() => {
            performance.mark("pf-drag-first-frame");
            performance.measure(
              "pf-drag-pointerdown-to-first-frame",
              "pf-drag-pointerdown-start",
              "pf-drag-first-frame",
            );
          });
        });
        observer.observe(root, {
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
          performance.getEntriesByName("pf-drag-pointerdown-to-first-frame", "measure").length ===
          1,
        undefined,
        { timeout: 5_000 },
      );
    }

    if (collect) {
      await page.evaluate(() => {
        const overlay = document.querySelector<HTMLElement>(".pf-panel-drag");
        if (overlay === null) throw new Error("Panel drag overlay was not mounted");
        if (overlay.dataset.workspaceDropKind === "edge") {
          throw new Error("The warmup movement unexpectedly entered an edge drop zone");
        }

        const onTargetMove = (event: PointerEvent) => {
          if (!event.isTrusted) return;
          performance.mark("pf-drag-target-move-start");
          document.removeEventListener("pointermove", onTargetMove, true);
        };
        document.addEventListener("pointermove", onTargetMove, true);

        const observer = new MutationObserver(() => {
          if (
            performance.getEntriesByName("pf-drag-target-move-start", "mark").length === 0 ||
            overlay.dataset.workspaceDropKind !== "edge"
          ) {
            return;
          }
          performance.mark("pf-drag-first-edge-preview");
          performance.measure(
            "pf-drag-move-to-preview",
            "pf-drag-target-move-start",
            "pf-drag-first-edge-preview",
          );
          observer.disconnect();
        });
        observer.observe(overlay, {
          attributes: true,
          attributeFilter: ["data-workspace-drop-kind", "data-workspace-drop-edge"],
        });
      });
    }

    await page.mouse.move(
      targetRect.x + targetRect.width - 4,
      targetRect.y + targetRect.height / 2,
      { steps: 1 },
    );
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLElement>(".pf-panel-drag")?.dataset.workspaceDropKind === "edge",
      undefined,
      { timeout: 5_000 },
    );

    let timings: Timings = {
      pointerDownHandlerMs: 0,
      pointerDownToFirstDragFrameMs: 0,
      pointerMoveToPreviewMs: 0,
    };
    let environment: Environment = {
      userAgent: "",
      hardwareConcurrency: 0,
      devicePixelRatio: 1,
      viewport: { width: 1280, height: 720 },
      visibility: "visible",
    };

    if (collect) {
      await page.waitForFunction(
        () => performance.getEntriesByName("pf-drag-move-to-preview", "measure").length === 1,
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
            "pf-drag-pointerdown-handler",
            "measure",
          )[0]?.duration,
          pointerDownToFirstDragFrameMs: performance.getEntriesByName(
            "pf-drag-pointerdown-to-first-frame",
            "measure",
          )[0]?.duration,
          pointerMoveToPreviewMs: performance.getEntriesByName(
            "pf-drag-move-to-preview",
            "measure",
          )[0]?.duration,
        },
      }));
      if (
        captured.timings.pointerDownHandlerMs === undefined ||
        captured.timings.pointerDownToFirstDragFrameMs === undefined ||
        captured.timings.pointerMoveToPreviewMs === undefined ||
        !Number.isFinite(captured.timings.pointerDownHandlerMs) ||
        !Number.isFinite(captured.timings.pointerDownToFirstDragFrameMs) ||
        !Number.isFinite(captured.timings.pointerMoveToPreviewMs)
      ) {
        throw new Error("The drag benchmark did not capture finite pointer and preview timings");
      }
      environment = captured.environment;
      timings = {
        pointerDownHandlerMs: captured.timings.pointerDownHandlerMs,
        pointerDownToFirstDragFrameMs: captured.timings.pointerDownToFirstDragFrameMs,
        pointerMoveToPreviewMs: captured.timings.pointerMoveToPreviewMs,
      };
    }

    await page.mouse.up();
    await page.waitForFunction(
      ({ groupCount, panelKey }) => {
        const groups = document.querySelectorAll("[data-workspace-group]");
        const tab = Array.from(document.querySelectorAll<HTMLElement>("[data-workspace-panel-tab]"))
          .find((candidate) => candidate.dataset.workspacePanelTab === panelKey);
        const group = tab?.closest<HTMLElement>("[data-workspace-group]");
        return (
          groups.length > groupCount && group?.getAttribute("data-workspace-group") !== "primary"
        );
      },
      { groupCount: initialGroupCount, panelKey: sourcePanelKey },
      { timeout: 5_000 },
    );

    if (!collect) {
      const captured = await page.evaluate(() => ({
        environment: {
          userAgent: navigator.userAgent,
          hardwareConcurrency: navigator.hardwareConcurrency,
          devicePixelRatio,
          viewport: { width: innerWidth, height: innerHeight },
          visibility: document.visibilityState,
        },
      }));
      environment = captured.environment;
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
      throw new Error("Missing paired drag samples for round " + round);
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
