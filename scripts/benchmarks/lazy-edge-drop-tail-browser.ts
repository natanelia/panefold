// Paired browser experiment. Both URLs must serve production builds with the
// identical benchmark-only starter expansion from the workflow.
import { chromium, expect, type Browser, type Locator } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { cpus, platform, release } from "node:os";

const urls = {
  baseline: process.env.PF_BASELINE_URL ?? "http://127.0.0.1:4174",
  candidate: process.env.PF_CANDIDATE_URL ?? "http://127.0.0.1:4173",
};
const workloads = [
  {
    name: "starter-32",
    cpuSlowdown: 1,
    path: "/?fixture=starter&benchmarkTabs=32",
    first: "notes",
    second: "map-canvas",
    undo: "Undo layout",
  },
  {
    name: "starter-32-slow-cpu",
    cpuSlowdown: 4,
    path: "/?fixture=starter&benchmarkTabs=32",
    first: "notes",
    second: "map-canvas",
    undo: "Undo layout",
  },
] as const;
type Workload = (typeof workloads)[number];
type Variant = keyof typeof urls;
const clickSamples = 100;
const dragSamples = 48;
// Rotate hold buckets within each matched session. Nonzero holds vary arrival
// phase without changing the paired schedule; zero reproduces the immediate move.
const dragHoldBucketsMs = [0, 16, 50, 100] as const;
function dragHoldMs(index: number, round: number): number {
  if (index < 0) return 0;
  const bucket = dragHoldBucketsMs[(index + round) % dragHoldBucketsMs.length]!;
  return bucket === 0 ? 0 : bucket + ((index * 7 + round * 3) % 17);
}
async function holdBeforeMove(index: number, round: number): Promise<void> {
  const delay = dragHoldMs(index, round);
  if (delay > 0) await new Promise<void>((resolve) => setTimeout(resolve, delay));
}
const rounds = 8;

async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  if (rect === null) throw new Error("Missing tab geometry");
  return rect;
}

async function readRevision(locator: Locator): Promise<number> {
  const match = /^Revision (\d+)$/.exec((await locator.textContent())?.trim() ?? "");
  if (match === null) throw new Error("Expected numeric workspace revision");
  return Number(match[1]);
}

async function run(browser: Browser, variant: Variant, workload: Workload, round: number) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: workload.cpuSlowdown });
    page.on("pageerror", (error) => {
      console.error(`${workload.name} ${variant} page error:`, error);
    });
    await page.goto(urls[variant] + workload.path);
    const group = page.locator('[data-workspace-group="primary"]');
    const tab = (id: string) => group.locator(`[data-workspace-panel-tab="${id}"]`);
    await expect(tab(workload.first)).toBeVisible();
    await expect(tab(workload.second)).toBeVisible();
    if (workload.path.includes("benchmarkTabs=32")) {
      await expect(page.locator('[data-workspace-group="inspector"] [role="tab"]')).toHaveCount(32);
    }
    const switchTab = async (index: number) => {
      const selected = tab(index % 2 === 0 ? workload.second : workload.first);
      await selected.click();
      await expect(selected).toHaveAttribute("aria-selected", "true");
    };
    await tab(workload.first).click();
    for (let index = 0; index < 6; index += 1) await switchTab(index);
    await page.evaluate((count) => {
      let remaining = count;
      let downStart: number | undefined;
      const tabEvent = (event: MouseEvent) =>
        event.isTrusted &&
        event.target instanceof Element &&
        event.target.closest("[data-workspace-panel-tab]") !== null;
      const down = (event: PointerEvent) => {
        if (tabEvent(event)) downStart = performance.now();
      };
      const bubble = (event: PointerEvent) => {
        if (tabEvent(event) && downStart !== undefined) {
          performance.measure("down-handler", { start: downStart, end: performance.now() });
        }
      };
      const click = (event: MouseEvent) => {
        if (!tabEvent(event)) return;
        const start = performance.now();
        const pointerStart = downStart;
        downStart = undefined;
        requestAnimationFrame(() => {
          const firstFrame = performance.now();
          performance.measure("click-first-frame", { start, end: firstFrame });
          if (pointerStart !== undefined) {
            performance.measure("down-first-frame", { start: pointerStart, end: firstFrame });
          }
          requestAnimationFrame(() => {
            const end = performance.now();
            performance.measure("click-second-frame", { start, end });
            if (pointerStart !== undefined) {
              performance.measure("down-second-frame", { start: pointerStart, end });
            }
          });
        });
        remaining -= 1;
        if (remaining === 0) {
          document.removeEventListener("pointerdown", down, true);
          document.removeEventListener("pointerdown", bubble);
          document.removeEventListener("click", click, true);
        }
      };
      document.addEventListener("pointerdown", down, true);
      document.addEventListener("pointerdown", bubble);
      document.addEventListener("click", click, true);
    }, clickSamples);
    for (let index = 0; index < clickSamples; index += 1) {
      // Vary arrival phase; locator.click waits for stable animation frames and
      // can lock the input phase to the refresh cadence.
      const selected = tab(index % 2 === 0 ? workload.second : workload.first);
      await selected.scrollIntoViewIfNeeded();
      const rect = await box(selected);
      await page.evaluate(
        (delay) => new Promise<void>((resolve) => setTimeout(resolve, delay)),
        (index * 7 + round * 3) % 17,
      );
      await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
      await expect(selected).toHaveAttribute("aria-selected", "true");
      await page.waitForFunction(
        (count) => performance.getEntriesByName("click-second-frame", "measure").length === count,
        index + 1,
      );
    }
    const source = tab("notes");
    const target = page.locator(
      '[data-workspace-group="inspector"] [data-workspace-panel-tab="feature-inspector"]',
    );
    const revision = page.getByText(/^Revision \d+$/, { exact: true });
    const host = page.locator('[data-workspace-panel-host="notes"]');
    const hostId = await host.getAttribute("id");
    if (!hostId) throw new Error("Missing persistent panel host ID");
    // The control's click sequence ends on App.tsx. Select the source outside
    // the measured interval so pointer-down does not add a selection commit.
    await source.click();
    await expect(source).toHaveAttribute("aria-selected", "true");
    const tabs = page.locator('[data-workspace-group="inspector"] [role="tab"]');
    const tabIds = () =>
      tabs.evaluateAll((items) =>
        items.map((item) => item.getAttribute("data-workspace-panel-tab")),
      );
    const initialOrder = await tabIds();
    if (initialOrder[0] !== "feature-inspector") throw new Error("Unexpected initial tab order");
    for (let index = -2; index < dragSamples; index += 1) {
      await source.scrollIntoViewIfNeeded();
      await target.scrollIntoViewIfNeeded();
      const origin = await box(source);
      const destination = await box(target);
      const initial = await readRevision(revision);
      if (index >= 0) {
        await page.evaluate(() => {
          let downStart: number | undefined;
          let moveStart: number | undefined;
          document.addEventListener(
            "pointerdown",
            () => {
              downStart = performance.now();
            },
            { capture: true, once: true },
          );
          const move = (event: PointerEvent) => {
            if (event.isTrusted && event.buttons === 1) moveStart ??= performance.now();
          };
          document.addEventListener("pointermove", move, true);
          const observer = new MutationObserver(() => {
            if (
              moveStart !== undefined &&
              document.querySelector('[data-workspace-drop-kind="tab-insert"]') !== null
            ) {
              const start = moveStart;
              const down = downStart;
              if (down === undefined) throw new Error("Missing drag pointer-down");
              performance.measure("drag-preview", { start, end: performance.now() });
              requestAnimationFrame(() => {
                const end = performance.now();
                performance.measure("drag-preview-first-frame", { start, end });
                performance.measure("drag-preview-down-first-frame", { start: down, end });
                requestAnimationFrame(() => {
                  const end = performance.now();
                  performance.measure("drag-preview-second-frame", { start, end });
                  performance.measure("drag-preview-down-second-frame", { start: down, end });
                });
              });
              document.removeEventListener("pointermove", move, true);
              observer.disconnect();
            }
          });
          observer.observe(document.body, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ["data-workspace-drop-kind"],
          });
          document.addEventListener(
            "pointerup",
            () => {
              const start = performance.now();
              requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                  performance.measure("drag-commit-second-frame", {
                    start,
                    end: performance.now(),
                  });
                });
              });
            },
            { capture: true, once: true },
          );
        });
      }
      await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2);
      await page.mouse.down();
      await holdBeforeMove(index, round);
      await page.mouse.move(destination.x + 3, destination.y + destination.height / 2);
      await expect(page.locator("[data-workspace-panel-drag]")).toHaveAttribute(
        "data-workspace-drop-kind",
        "tab-insert",
      );
      if (index >= 0) {
        await page.waitForFunction(
          (count) =>
            performance.getEntriesByName("drag-preview-second-frame", "measure").length === count,
          index + 1,
        );
      }
      await page.mouse.up();
      await expect(revision).toHaveText(`Revision ${initial + 1}`);
      await expect.poll(tabIds).toEqual(["notes", ...initialOrder]);
      await expect(host).toHaveAttribute("id", hostId ?? "");
      if (index >= 0) {
        await page.waitForFunction(
          (count) =>
            performance.getEntriesByName("drag-commit-second-frame", "measure").length === count,
          index + 1,
        );
      }
      await page.getByRole("button", { name: workload.undo, exact: true }).click();
      await expect(source).toBeVisible();
      await expect.poll(tabIds).toEqual(initialOrder);
      await expect(host).toHaveAttribute("id", hostId);
      await expect(page.locator("[data-workspace-panel-drag]")).toHaveCount(0);
    }
    // Exercise the newly deferred work itself: first edge preview and exact
    // committed split, not just the faster click or unrelated insertion path.
    const edgeSamples = workload.path.includes("fixture=starter") ? dragSamples : 0;
    if (edgeSamples > 0) {
      const content = page.locator(
        '[data-workspace-group="inspector"] [data-workspace-panel-slot]',
      );
      const overlay = page.locator("[data-workspace-panel-drag]");
      const movedTab = page.locator('[data-workspace-panel-tab="notes"]');
      for (let index = -2; index < edgeSamples; index += 1) {
        await source.click();
        await expect(source).toHaveAttribute("aria-selected", "true");
        const origin = await box(source);
        const destination = await box(content);
        const initial = await readRevision(revision);
        const oldGroups = await page.locator("[data-workspace-group]").count();
        if (index >= 0) {
          await page.evaluate(() => {
            let downStart: number | undefined;
            let start: number | undefined;
            document.addEventListener(
              "pointerdown",
              () => {
                downStart = performance.now();
              },
              { capture: true, once: true },
            );
            const move = (event: PointerEvent) => {
              if (event.isTrusted && event.buttons === 1) start ??= performance.now();
            };
            document.addEventListener("pointermove", move, true);
            const observer = new MutationObserver(() => {
              if (
                start !== undefined &&
                document.querySelector('[data-workspace-drop-kind="edge"]') !== null
              ) {
                const moveStart = start;
                const down = downStart;
                if (down === undefined) throw new Error("Missing edge pointer-down");
                performance.measure("edge-preview", { start: moveStart, end: performance.now() });
                requestAnimationFrame(() => {
                  const end = performance.now();
                  performance.measure("edge-preview-first-frame", { start: moveStart, end });
                  performance.measure("edge-preview-down-first-frame", { start: down, end });
                  requestAnimationFrame(() => {
                    const end = performance.now();
                    performance.measure("edge-preview-second-frame", { start: moveStart, end });
                    performance.measure("edge-preview-down-second-frame", { start: down, end });
                  });
                });
                document.removeEventListener("pointermove", move, true);
                observer.disconnect();
              }
            });
            observer.observe(document.body, {
              subtree: true,
              childList: true,
              attributes: true,
              attributeFilter: ["data-workspace-drop-kind"],
            });
            document.addEventListener(
              "pointerup",
              () => {
                const start = performance.now();
                requestAnimationFrame(() => {
                  requestAnimationFrame(() => {
                    performance.measure("edge-commit-second-frame", {
                      start,
                      end: performance.now(),
                    });
                  });
                });
              },
              { capture: true, once: true },
            );
          });
        }
        await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2);
        await page.mouse.down();
        await holdBeforeMove(index, round);
        await page.mouse.move(destination.x + 3, destination.y + destination.height / 2);
        await expect(overlay).toHaveAttribute("data-workspace-drop-kind", "edge");
        await expect(overlay).toHaveAttribute("data-workspace-drop-edge", "inline-start");
        await expect(overlay.locator(".pf-panel-drop-preview")).toBeVisible();
        if (index >= 0) {
          await page.waitForFunction(
            (count) =>
              performance.getEntriesByName("edge-preview-second-frame", "measure").length === count,
            index + 1,
          );
        }
        await page.mouse.up();
        await expect(revision).toHaveText(`Revision ${initial + 1}`);
        await expect(page.locator("[data-workspace-group]")).toHaveCount(oldGroups + 1);
        await expect(source).toHaveCount(0);
        await expect(movedTab).toHaveAttribute("aria-selected", "true");
        await expect(host).toHaveAttribute("id", hostId);
        if (index >= 0) {
          await page.waitForFunction(
            (count) =>
              performance.getEntriesByName("edge-commit-second-frame", "measure").length === count,
            index + 1,
          );
        }
        await page.getByRole("button", { name: workload.undo, exact: true }).click();
        await expect(source).toBeVisible();
        await expect(page.locator("[data-workspace-group]")).toHaveCount(oldGroups);
        await expect.poll(tabIds).toEqual(initialOrder);
        await expect(host).toHaveAttribute("id", hostId);
        await expect(overlay).toHaveCount(0);
      }
    }
    const result = await page.evaluate(() => {
      const metrics = [
        "down-handler",
        "click-first-frame",
        "down-first-frame",
        "click-second-frame",
        "down-second-frame",
        "drag-preview",
        "drag-preview-first-frame",
        "drag-preview-second-frame",
        "drag-preview-down-first-frame",
        "drag-preview-down-second-frame",
        "drag-commit-second-frame",
        "edge-preview",
        "edge-preview-first-frame",
        "edge-preview-second-frame",
        "edge-preview-down-first-frame",
        "edge-preview-down-second-frame",
        "edge-commit-second-frame",
      ];
      return {
        environment: {
          userAgent: navigator.userAgent,
          hardwareConcurrency: navigator.hardwareConcurrency,
          viewport: { width: innerWidth, height: innerHeight },
          visibility: document.visibilityState,
        },
        timings: Object.fromEntries(
          metrics.map((name) => [
            name,
            performance.getEntriesByName(name, "measure").map((entry) => entry.duration),
          ]),
        ),
      };
    });
    for (const [name, samples] of Object.entries(result.timings)) {
      const expected = name.startsWith("edge-")
        ? edgeSamples
        : name.startsWith("drag-")
          ? dragSamples
          : clickSamples;
      if (samples.length !== expected) {
        throw new Error(`Missing samples: ${workload.name} ${variant} ${name}: ${samples.length}`);
      }
    }
    // Separate from latency samples. A forced GC reports retained, not peak, heap.
    await cdp.send("HeapProfiler.collectGarbage");
    const heap = await cdp.send("Runtime.getHeapUsage");
    await cdp.detach();
    return {
      variant,
      workload: workload.name,
      cpuSlowdown: workload.cpuSlowdown,
      round,
      ...result,
      dragHoldsMs: Array.from({ length: dragSamples }, (_, index) => dragHoldMs(index, round)),
      retainedHeapBytes: heap.usedSize,
    };
  } finally {
    await context.close();
  }
}

await mkdir("artifacts/lazy-edge-drop-tail", { recursive: true });
const browser = await chromium.launch();
const results: Awaited<ReturnType<typeof run>>[] = [];
try {
  for (let round = 0; round < rounds; round += 1) {
    for (const workload of workloads) {
      const order: Variant[] =
        round % 2 === 0 ? ["baseline", "candidate"] : ["candidate", "baseline"];
      for (const variant of order) {
        results.push(await run(browser, variant, workload, round));
        await writeFile(
          "artifacts/lazy-edge-drop-tail/raw.json",
          JSON.stringify(
            {
              baseline: process.env.PF_BASE_SHA,
              candidate: process.env.PF_HEAD_SHA,
              browser: browser.version(),
              node: process.version,
              os: {
                platform: platform(),
                release: release(),
                cpu: cpus()[0]?.model,
                logicalCpus: cpus().length,
              },
              rounds,
              clickSamples,
              dragSamples,
              dragHoldBucketsMs,
              results,
            },
            null,
            2,
          ),
        );
        process.stdout.write(`${round + 1}/${rounds} ${workload.name} ${variant} complete\n`);
      }
    }
  }
} finally {
  await browser.close();
}
