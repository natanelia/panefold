import { expect, test } from "@playwright/test";
import { copyFile, mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const measuredSwitches = 30;
const profiledSwitches = 20;

test("capture the production workbench tab-switch baseline", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  // The subsequent site suite clears test-results before the CI artifact upload.
  // Both suites use non-HTML reporters; this separate, ignored directory survives.
  const evidenceDir = join("playwright-report", "tab-switch-profile", `attempt-${testInfo.retry}`);
  await mkdir(evidenceDir, { recursive: true });
  await page.goto("/?fixture=code");
  const group = page.locator('[data-workspace-group="primary"]');
  const app = group.getByRole("tab", { name: "App.tsx" });
  const workspace = group.getByRole("tab", { name: "workspace.ts" });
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
    const capture = (event: MouseEvent) => {
      if (
        !event.isTrusted ||
        !(event.target instanceof Element) ||
        event.target.closest("[data-workspace-panel-tab]") === null
      ) {
        return;
      }

      const start = performance.now();
      requestAnimationFrame(() => {
        performance.measure("pf-switch-first-frame", { start, end: performance.now() });
        requestAnimationFrame(() => {
          performance.measure("pf-switch-second-frame", { start, end: performance.now() });
        });
      });

      remaining -= 1;
      if (remaining === 0) document.removeEventListener("click", capture, true);
    };
    document.addEventListener("click", capture, true);
  }, measuredSwitches);

  for (let index = 0; index < measuredSwitches; index += 1) {
    await switchTab(index);
    await page.waitForFunction(
      (count) => performance.getEntriesByName("pf-switch-second-frame", "measure").length === count,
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
    firstFrameMs: performance
      .getEntriesByName("pf-switch-first-frame", "measure")
      .map((entry) => entry.duration),
    secondFrameMs: performance
      .getEntriesByName("pf-switch-second-frame", "measure")
      .map((entry) => entry.duration),
  }));
  expect(timings.firstFrameMs).toHaveLength(measuredSwitches);
  expect(timings.secondFrameMs).toHaveLength(measuredSwitches);
  await writeFile(join(evidenceDir, "tab-switch-timings.json"), JSON.stringify(timings, null, 2));
  await testInfo.attach("tab-switch-timings.json", {
    body: Buffer.from(JSON.stringify(timings, null, 2)),
    contentType: "application/json",
  });

  // Sample JavaScript separately: profiling overhead must not contaminate the
  // preceding frame measurements. Retain raw call frames for source mapping.
  const client = await page.context().newCDPSession(page);
  try {
    await client.send("Profiler.enable");
    await client.send("Profiler.setSamplingInterval", { interval: 1000 });
    await client.send("Profiler.start");
    try {
      for (let index = 0; index < profiledSwitches; index += 1) {
        await switchTab(index);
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
});
