import { expect, test } from "@playwright/test";
import { copyFile, mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const measuredSwitches = 30;
const profiledSwitches = 20;

test.describe.configure({ mode: "default" });

for (const fixture of ["starter", "code"] as const) {
  test(`profile ${fixture} tab switching after deferred insertion`, async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    // The subsequent site suite clears test-results before the CI artifact upload.
    // Both suites use non-HTML reporters; this separate, ignored directory survives.
    const evidenceDir = join(
      "playwright-report",
      "tab-switch-profile",
      fixture,
      `attempt-${testInfo.retry}`,
    );
    await mkdir(evidenceDir, { recursive: true });
    const throttle = await page.context().newCDPSession(page);
    await throttle.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.goto(`/?fixture=${fixture}`);
    const group = page.locator('[data-workspace-group="primary"]');
    const app =
      fixture === "starter"
        ? group.locator('[data-workspace-panel-tab="notes"]')
        : group.getByRole("tab", { name: "App.tsx" });
    const workspace =
      fixture === "starter"
        ? group.locator('[data-workspace-panel-tab="map-canvas"]')
        : group.getByRole("tab", { name: "workspace.ts" });
    await expect(app).toBeVisible();
    await expect(workspace).toBeVisible();

    const switchTab = async (index: number) => {
      const tab = index % 2 === 0 ? workspace : app;
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
    };

    await app.click();
    // Warm the real application, including its runtime and panel hosts.
    for (let index = 0; index < 6; index += 1) {
      await switchTab(index);
    }

    await page.evaluate((count) => {
      let remaining = count;
      let pointerDownStart: number | undefined;
      const isTabEvent = (event: MouseEvent) =>
        event.isTrusted &&
        event.target instanceof Element &&
        event.target.closest("[data-workspace-panel-tab]") !== null;

      // The React pointerdown handler prepares drag plans before the click.
      // Document capture/bubble brackets synchronous event handling at the root.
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
            performance.measure("pf-switch-pointerdown-first-frame", { start: downStart, end });
          }
          requestAnimationFrame(() => {
            const end = performance.now();
            performance.measure("pf-switch-second-frame", { start, end });
            // Includes any time between pointerdown and click; a proxy, not
            // physical input-to-display latency.
            if (downStart !== undefined) {
              performance.measure("pf-switch-pointerdown-second-frame", { start: downStart, end });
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
        (count) =>
          performance.getEntriesByName("pf-switch-second-frame", "measure").length === count,
        index + 1,
      );
    }

    const timings = await page.evaluate(() => ({
      environment: {
        userAgent: navigator.userAgent,
        hardwareConcurrency: navigator.hardwareConcurrency,
        devicePixelRatio,
        viewport: { width: innerWidth, height: innerHeight },
        visibility: document.visibilityState,
      },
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
    }));
    expect(timings.pointerDownHandlerMs).toHaveLength(measuredSwitches);
    expect(timings.pointerDownFirstFrameMs).toHaveLength(measuredSwitches);
    expect(timings.pointerDownSecondFrameMs).toHaveLength(measuredSwitches);
    expect(timings.firstFrameMs).toHaveLength(measuredSwitches);
    expect(timings.secondFrameMs).toHaveLength(measuredSwitches);
    const report = { fixture, cpuThrottle: 4, ...timings };
    await writeFile(join(evidenceDir, "tab-switch-timings.json"), JSON.stringify(report, null, 2));
    await testInfo.attach("tab-switch-timings.json", {
      body: Buffer.from(JSON.stringify(report, null, 2)),
      contentType: "application/json",
    });

    // Profile only renderer work around trusted CDP input. Playwright locator
    // clicks and assertion polling add driver round trips between switches; keep
    // those outside the CPU profile so the sample is easier to attribute.
    const workspaceBounds = await workspace.boundingBox();
    const appBounds = await app.boundingBox();
    expect(workspaceBounds).not.toBeNull();
    expect(appBounds).not.toBeNull();
    const profileTargets = [workspaceBounds, appBounds] as const;
    const client = await page.context().newCDPSession(page);
    try {
      await client.send("Profiler.enable");
      await client.send("Profiler.setSamplingInterval", { interval: 1000 });
      await client.send("Profiler.start");
      try {
        for (let index = 0; index < profiledSwitches; index += 1) {
          const tab = index % 2 === 0 ? workspace : app;
          const bounds = profileTargets[index % 2];
          if (bounds == null) throw new Error("A profiled tab has no visible bounds");
          const x = bounds.x + bounds.width / 2;
          const y = bounds.y + bounds.height / 2;
          await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
          await client.send("Input.dispatchMouseEvent", {
            type: "mousePressed",
            x,
            y,
            button: "left",
            clickCount: 1,
          });
          await client.send("Input.dispatchMouseEvent", {
            type: "mouseReleased",
            x,
            y,
            button: "left",
            clickCount: 1,
          });
          await expect(tab).toHaveAttribute("aria-selected", "true");
          await page.evaluate(
            () =>
              new Promise<void>((resolve) => {
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
              }),
          );
        }
      } finally {
        const { profile } = await client.send("Profiler.stop");
        await writeFile(join(evidenceDir, "tab-switch.cpuprofile"), JSON.stringify(profile));
        await testInfo.attach("tab-switch.cpuprofile", {
          body: Buffer.from(JSON.stringify(profile)),
          contentType: "application/json",
        });
      }
    } finally {
      await client.detach();
    }

    // Preserve the exact production build maps rather than remapping a later build.
    const assetsDir = join("apps", "demo", "dist", "assets");
    const sourceMaps = (await readdir(assetsDir)).filter((name) => name.endsWith(".js.map"));
    expect(sourceMaps.length).toBeGreaterThan(0);
    for (const name of sourceMaps) {
      await copyFile(join(assetsDir, name), join(evidenceDir, name));
    }
    await throttle.detach();
  });
}
