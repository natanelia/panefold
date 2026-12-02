import type { ResolvedLayout } from "@panefold/geometry";
import { describe, expect, it } from "vitest";

import { solveWorkspaceProjectionLayout } from "../src/geometry";
import { mergeResolvedLayouts } from "../src/layout-records";
import type { WorkspaceProjection } from "../src/types";

const bounds = { inlineStart: 10, blockStart: 20, inlineSize: 800, blockSize: 600 };

describe("geometry records", () => {
  it("keeps prototype-sensitive projection IDs as own geometry entries", () => {
    const projection: WorkspaceProjection = {
      revision: "0",
      rootNodeId: "__proto__",
      nodes: {
        ["__proto__"]: { kind: "group", id: "__proto__", groupId: "__proto__" },
      },
      groups: {
        ["__proto__"]: {
          id: "__proto__",
          panelIds: [],
          selectedPanelId: "",
          label: "Prototype",
        },
      },
      panels: {},
    };

    const layout = solveWorkspaceProjectionLayout(projection, bounds);

    expect(Object.getPrototypeOf(layout.nodeRects)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(layout.groupRects)).toBe(Object.prototype);
    expect(Object.hasOwn(layout.nodeRects, "__proto__")).toBe(true);
    expect(Object.hasOwn(layout.groupRects, "__proto__")).toBe(true);
    expect(layout.nodeRects["__proto__"]).toEqual(bounds);
    expect(layout.groupRects["__proto__"]).toEqual(bounds);
  });

  it("does not resolve a missing prototype-sensitive projection node from Object.prototype", () => {
    const projection: WorkspaceProjection = {
      revision: "0",
      rootNodeId: "constructor",
      nodes: {},
      groups: {},
      panels: {},
    };

    const layout = solveWorkspaceProjectionLayout(projection, bounds);

    expect(Object.hasOwn(layout.nodeRects, "constructor")).toBe(false);
    expect(layout.diagnostics).toContainEqual({
      code: "MISSING_NODE",
      message: "Layout node constructor is missing from the renderer projection.",
      nodeId: "constructor",
    });
  });

  it("preserves prototype-sensitive own entries when merging surface layouts", () => {
    const main: ResolvedLayout = {
      rootNodeId: "__proto__",
      nodeRects: { ["__proto__"]: bounds },
      groupRects: { ["__proto__"]: bounds },
      splitters: [],
      collapsedNodeIds: [],
      diagnostics: [],
    };
    const floating: ResolvedLayout = {
      rootNodeId: "floating-root",
      nodeRects: { "floating-root": bounds },
      groupRects: { floating: bounds },
      splitters: [],
      collapsedNodeIds: [],
      diagnostics: [],
    };

    const merged = mergeResolvedLayouts(main, [floating]);

    expect(Object.getPrototypeOf(merged.nodeRects)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(merged.groupRects)).toBe(Object.prototype);
    expect(Object.hasOwn(merged.nodeRects, "__proto__")).toBe(true);
    expect(Object.hasOwn(merged.groupRects, "__proto__")).toBe(true);
    expect(merged.nodeRects["__proto__"]).toEqual(bounds);
    expect(merged.groupRects["__proto__"]).toEqual(bounds);
    expect(merged.nodeRects["floating-root"]).toEqual(bounds);
    expect(merged.groupRects.floating).toEqual(bounds);
  });
});
