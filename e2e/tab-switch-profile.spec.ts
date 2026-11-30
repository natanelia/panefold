import { expect, test } from "@playwright/test";

const measuredSwitches = 30;
const profiledSwitches = 20;

test("capture the production workbench tab-switch baseline", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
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
      await testInfo.attach("tab-switch.cpuprofile", {
        body: Buffer.from(JSON.stringify(profile)),
        contentType: "application/json",
      });
    }
  } finally {
    await client.detach();
  }
});
