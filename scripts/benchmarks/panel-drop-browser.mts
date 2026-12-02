import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";

const [baselineUrl, candidateUrl] = process.argv.slice(2);
if (baselineUrl === undefined || candidateUrl === undefined) {
  throw new Error("Usage: node scripts/benchmarks/panel-drop-browser.mts <baseline-url> <candidate-url>");
}

const cpuThrottle = 4;
const warmupSwitches = 6;
const measuredSwitches = 30;
const pairedRounds = 5;
const fixtures = ["starter", "code"] as const;
const metrics = [
  "pointerDownHandlerMs",
  "pointerDownFirstFrameMs",
  "pointerDownSecondFrameMs",
  "firstFrameMs",
  "secondFrameMs",
] as const;

type Metric = (typeof metrics)[number];
type Timings = Record<Metric, number[]>;
interface Run {
  readonly fixture: (typeof fixtures)[number];
  readonly variant: "baseline" | "candidate";
  readonly round: number;
  readonly environment: {
    readonly userAgent: string;
    readonly hardwareConcurrency: number;
    readonly devicePixelRatio: number;
    readonly viewport: { readonly width: number; readonly height: number };
    readonly visibility: string;
  };
  readonly timings: Timings;
}

interface FixtureReport {
  readonly baseline: Record<Metric, ReturnType<typeof summarize>>;
  readonly candidate: Record<Metric, ReturnType<typeof summarize>>;
  readonly paired: Record<Metric, ReturnType<typeof pairedSummary>>;
  readonly runs: Run[];
}

const browser = await chromium.launch({ headless: true });
const runs: Run[] = [];
try {
  for (const fixture of fixtures) {
    for (let round = 0; round < pairedRounds; round += 1) {
      const order =
        round % 2 === 0
          ? (["baseline", "candidate"] as const)
          : (["candidate", "baseline"] as const);
      for (const variant of order) {
        const url = variant === "baseline" ? baselineUrl : candidateUrl;
        const result = await measure(browser, url, fixture);
        runs.push({ fixture, variant, round: round + 1, ...result });
        console.log(
          JSON.stringify({
            fixture,
            variant,
            round: round + 1,
            pointerDownHandler: summarize(result.timings.pointerDownHandlerMs),
            pointerDownFirstFrame: summarize(result.timings.pointerDownFirstFrameMs),
          }),
        );
      }
    }
  }

  const fixtureReports = Object.fromEntries(
    fixtures.map((fixture) => {
      const baselineRuns = runs.filter(
        (run) => run.fixture === fixture && run.variant === "baseline",
      );
      const candidateRuns = runs.filter(
        (run) => run.fixture === fixture && run.variant === "candidate",
      );
      return [
        fixture,
        {
          baseline: aggregate(baselineRuns),
          candidate: aggregate(candidateRuns),
          paired: Object.fromEntries(
            metrics.map((metric) => [
              metric,
              pairedSummary(baselineRuns, candidateRuns, metric),
            ]),
          ) as Record<Metric, ReturnType<typeof pairedSummary>>,
          runs: runs.filter((run) => run.fixture === fixture),
        },
      ];
    }),
  ) as Record<(typeof fixtures)[number], FixtureReport>;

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
      warmupSwitches,
      measuredSwitchesPerRun: measuredSwitches,
      pairedRounds,
      order: "baseline/candidate, candidate/baseline, alternating",
    },
    fixtures: fixtureReports,
  };

  await mkdir("artifacts", { recursive: true });
  await writeFile("artifacts/panel-drop-browser.json", JSON.stringify(report, null, 2) + "\n");
  console.log(
    JSON.stringify({
      result: "completed",
      artifact: "artifacts/panel-drop-browser.json",
      fixtures: Object.fromEntries(
        fixtures.map((fixture) => {
          const result = report.fixtures[fixture];
          return [
            fixture,
            Object.fromEntries(
              metrics.map((metric) => [
                metric,
                {
                  baseline: result.baseline[metric],
                  candidate: result.candidate[metric],
                  paired: result.paired[metric],
                },
              ]),
            ),
          ];
        }),
      ),
    }),
  );
} finally {
  await browser.close();
}

async function measure(
  browserInstance: typeof browser,
  baseUrl: string,
  fixture: (typeof fixtures)[number],
): Promise<{
  readonly environment: Run["environment"];
  readonly timings: Timings;
}> {
  const context = await browserInstance.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const throttle = await context.newCDPSession(page);
  try {
    await throttle.send("Emulation.setCPUThrottlingRate", { rate: cpuThrottle });
    await page.goto(baseUrl + "/?fixture=" + fixture, { waitUntil: "domcontentloaded" });
    const group = page.locator('[data-workspace-group="primary"]');
    const app =
      fixture === "starter"
        ? group.locator('[data-workspace-panel-tab="notes"]')
        : group.getByRole("tab", { name: "App.tsx" });
    const workspace =
      fixture === "starter"
        ? group.locator('[data-workspace-panel-tab="map-canvas"]')
        : group.getByRole("tab", { name: "workspace.ts" });
    await app.waitFor({ state: "visible" });
    await workspace.waitFor({ state: "visible" });

    const switchTab = async (index: number) => {
      const tab = index % 2 === 0 ? workspace : app;
      await tab.click();
      if ((await tab.getAttribute("aria-selected")) !== "true") {
        throw new Error("Tab selection did not commit in the " + fixture + " fixture");
      }
    };

    await app.click();
    for (let index = 0; index < warmupSwitches; index += 1) await switchTab(index);

    await page.evaluate((sampleCount) => {
      let remaining = sampleCount;
      let pointerDownStart: number | undefined;
      const isTabEvent = (event: Event) =>
        event.isTrusted &&
        event.target instanceof Element &&
        event.target.closest("[data-workspace-panel-tab]") !== null;

      const pointerDownCapture = (event: PointerEvent) => {
        if (isTabEvent(event)) pointerDownStart = performance.now();
      };
      const pointerDownBubble = (event: PointerEvent) => {
        if (!isTabEvent(event) || pointerDownStart === undefined) return;
        performance.measure("pf-switch-pointerdown-handler", {
          start: pointerDownStart,
          end: performance.now(),
        });
      };
      const capture = (event: MouseEvent) => {
        if (!isTabEvent(event)) return;
        const start = performance.now();
        const downStart = pointerDownStart;
        pointerDownStart = undefined;
        requestAnimationFrame(() => {
          const end = performance.now();
          performance.measure("pf-switch-first-frame", { start, end });
          if (downStart !== undefined) {
            performance.measure("pf-switch-pointerdown-first-frame", {
              start: downStart,
              end,
            });
          }
          requestAnimationFrame(() => {
            const end = performance.now();
            performance.measure("pf-switch-second-frame", { start, end });
            if (downStart !== undefined) {
              performance.measure("pf-switch-pointerdown-second-frame", {
                start: downStart,
                end,
              });
            }
          });
        });
        remaining -= 1;
        if (remaining === 0) {
          document.removeEventListener("click", capture, true);
          document.removeEventListener("pointerdown", pointerDownCapture, true);
          document.removeEventListener("pointerdown", pointerDownBubble);
        }
      };
      document.addEventListener("pointerdown", pointerDownCapture, true);
      document.addEventListener("pointerdown", pointerDownBubble);
      document.addEventListener("click", capture, true);
    }, measuredSwitches);

    for (let index = 0; index < measuredSwitches; index += 1) {
      await switchTab(index);
      await page.waitForFunction(
        (count) => performance.getEntriesByName("pf-switch-second-frame", "measure").length === count,
        index + 1,
        { timeout: 5_000 },
      );
    }

    const capture = await page.evaluate(() => ({
      environment: {
        userAgent: navigator.userAgent,
        hardwareConcurrency: navigator.hardwareConcurrency,
        devicePixelRatio,
        viewport: { width: innerWidth, height: innerHeight },
        visibility: document.visibilityState,
      },
      timings: {
        pointerDownHandlerMs: performance
          .getEntriesByName("pf-switch-pointerdown-handler", "measure")
          .map((entry) => entry.duration),
        pointerDownFirstFrameMs: performance
          .getEntriesByName("pf-switch-pointerdown-first-frame", "measure")
          .map((entry) => entry.duration),
        pointerDownSecondFrameMs: performance
          .getEntriesByName("pf-switch-pointerdown-second-frame", "measure")
          .map((entry) => entry.duration),
        firstFrameMs: performance
          .getEntriesByName("pf-switch-first-frame", "measure")
          .map((entry) => entry.duration),
        secondFrameMs: performance
          .getEntriesByName("pf-switch-second-frame", "measure")
          .map((entry) => entry.duration),
      },
    }));
    for (const metric of metrics) {
      if (capture.timings[metric].length !== measuredSwitches) {
        throw new Error(
          "Expected " +
            measuredSwitches +
            " " +
            metric +
            " samples, got " +
            capture.timings[metric].length,
        );
      }
    }
    return capture;
  } finally {
    await throttle.detach();
    await context.close();
  }
}

function aggregate(values: readonly Run[]) {
  return Object.fromEntries(
    metrics.map((metric) => [
      metric,
      summarize(values.flatMap((run) => run.timings[metric])),
    ]),
  ) as Record<Metric, ReturnType<typeof summarize>>;
}

function pairedSummary(
  baselineRuns: readonly Run[],
  candidateRuns: readonly Run[],
  metric: Metric,
) {
  const rounds = baselineRuns.map((baselineRun, index) => {
    const candidateRun = candidateRuns[index];
    if (candidateRun === undefined) throw new Error("Missing paired candidate run");
    const baselineMedianMs = summarize(baselineRun.timings[metric]).median;
    const candidateMedianMs = summarize(candidateRun.timings[metric]).median;
    return {
      round: baselineRun.round,
      baselineMedianMs,
      candidateMedianMs,
      changePercent: Number(
        (((candidateMedianMs - baselineMedianMs) / baselineMedianMs) * 100).toFixed(2),
      ),
      speedup: Number((baselineMedianMs / candidateMedianMs).toFixed(3)),
    };
  });
  return {
    medianChangePercent: percentile(
      rounds.map((round) => round.changePercent).sort((a, b) => a - b),
      0.5,
    ),
    medianSpeedup: percentile(
      rounds.map((round) => round.speedup).sort((a, b) => a - b),
      0.5,
    ),
    rounds,
  };
}

function summarize(values: readonly number[]) {
  const sorted = [...values].sort((left, right) => left - right);
  const mean = sorted.reduce((sum, value) => sum + value, 0) / Math.max(1, sorted.length);
  return {
    samples: sorted.length,
    minimum: round(sorted[0] ?? 0),
    maximum: round(sorted.at(-1) ?? 0),
    mean: round(mean),
    median: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
  };
}

function percentile(values: readonly number[], quantile: number): number {
  if (values.length === 0) return 0;
  const position = (values.length - 1) * quantile;
  const lowerIndex = Math.floor(position);
  const upperIndex = Math.ceil(position);
  const lower = values[lowerIndex] ?? 0;
  const upper = values[upperIndex] ?? lower;
  return round(lower + (upper - lower) * (position - lowerIndex));
}

function round(value: number): number {
  return Number(value.toFixed(3));
}
