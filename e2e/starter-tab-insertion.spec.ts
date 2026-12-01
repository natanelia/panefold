import { expect, test, type Locator } from "@playwright/test";

async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  if (rect === null) throw new Error("Expected visible tab geometry");
  return rect;
}

async function readRevision(locator: Locator): Promise<number> {
  const match = /^Revision (\d+)$/.exec((await locator.textContent())?.trim() ?? "");
  if (match === null) throw new Error("Expected numeric workspace revision");
  return Number(match[1]);
}

for (const relation of ["before", "after"] as const) {
  test(`canonical starter inserts a foreign tab ${relation} and undoes once`, async ({ page }) => {
    await page.goto("/?fixture=starter");
    const source = page.locator(
      '[data-workspace-group="primary"] [data-workspace-panel-tab="notes"]',
    );
    const target = page.locator(
      '[data-workspace-group="inspector"] [data-workspace-panel-tab="feature-inspector"]',
    );
    const host = page.locator('[data-workspace-panel-host="notes"]');
    await expect(source).toBeVisible();
    await expect(target).toBeVisible();
    await page.locator('[data-workspace-panel-tab="map-canvas"]').click();
    await expect(page.locator('[data-workspace-panel-tab="map-canvas"]')).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await source.click();
    await expect(source).toHaveAttribute("aria-selected", "true");
    const hostId = await host.getAttribute("id");
    expect(hostId).toBeTruthy();
    const revision = page.getByText(/^Revision \d+$/, { exact: true });
    const initial = await readRevision(revision);
    const destination = await box(target);
    const origin = await box(source);
    await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      relation === "before" ? destination.x + 3 : destination.x + destination.width - 3,
      destination.y + destination.height / 2,
      { steps: 12 },
    );
    const overlay = page.locator("[data-workspace-panel-drag]");
    await expect(overlay).toHaveAttribute("data-workspace-drop-kind", "tab-insert");
    await expect(overlay.locator(".pf-tab-reorder-indicator")).toBeVisible();
    await page.mouse.up();
    await expect(revision).toHaveText(`Revision ${initial + 1}`);
    const tabs = page.locator('[data-workspace-group="inspector"] [role="tab"]');
    await expect
      .poll(() =>
        tabs.evaluateAll((items) =>
          items.map((item) => item.getAttribute("data-workspace-panel-tab")),
        ),
      )
      .toEqual(
        relation === "before" ? ["notes", "feature-inspector"] : ["feature-inspector", "notes"],
      );
    await expect(host).toHaveAttribute("id", hostId ?? "");
    await page.getByRole("button", { name: "Undo layout", exact: true }).click();
    await expect(source).toBeVisible();
    await expect(tabs).toHaveCount(1);
    await expect(tabs.first()).toHaveAttribute("data-workspace-panel-tab", "feature-inspector");
    await expect(host).toHaveAttribute("id", hostId ?? "");
    await expect(page.locator("[data-workspace-panel-drag]")).toHaveCount(0);
  });
}
