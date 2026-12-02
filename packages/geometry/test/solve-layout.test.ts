import fc from "fast-check";
import {
  DEFAULT_PANEL_CAPABILITIES,
  DEFAULT_PANEL_LIFECYCLE,
  MAIN_SURFACE_CAPABILITIES,
  commandId,
  createWorkspaceSnapshot,
  groupId,
  nodeId,
  panelId,
  surfaceId,
} from "@panefold/model";
import type { GroupRecord, LayoutNode, PanelConstraints, PanelRecord } from "@panefold/model";
import { describe, expect, it } from "vitest";

import { executeCommand } from "../../kernel/src/execute.js";
import { resizeAxis, solveLayout } from "../src/index.js";

function panel(name: string, constraints: PanelConstraints = {}): PanelRecord {
  return {
    id: panelId(name),
    type: "test",
    typeVersion: 1,
    parameters: null,
    capabilities: DEFAULT_PANEL_CAPABILITIES,
    constraints,
    lifecycle: DEFAULT_PANEL_LIFECYCLE,
  };
}

function group(name: string, panelNames: readonly string[], selected?: string): GroupRecord {
  const selectedPanelName = selected ?? panelNames[0];
  if (selectedPanelName === undefined) throw new RangeError("A test group requires one panel.");
  return {
    id: groupId(name),
    panelIds: panelNames.map(panelId),
    selectedPanelId: panelId(selectedPanelName),
    persistent: false,
  };
}

function groupNode(name: string, groupName = name): LayoutNode {
  return { kind: "group", id: nodeId(name), groupId: groupId(groupName) };
}

describe("solveLayout", () => {
  it("recursively solves logical n-ary splits with exact splitter conservation", () => {
    const panels = [panel("p1"), panel("p2"), panel("p3")];
    const groups = [group("g1", ["p1"]), group("g2", ["p2"]), group("g3", ["p3"])];
    const nodes: LayoutNode[] = [
      groupNode("n1", "g1"),
      groupNode("n2", "g2"),
      groupNode("n3", "g3"),
      {
        kind: "split",
        id: nodeId("nested"),
        axis: "block",
        children: [nodeId("n2"), nodeId("n3")],
        weights: [1, 1],
        collapsedChildIds: [],
      },
      {
        kind: "split",
        id: nodeId("root"),
        axis: "inline",
        children: [nodeId("n1"), nodeId("nested")],
        weights: [1, 2],
        collapsedChildIds: [],
      },
    ];
    const snapshot = createWorkspaceSnapshot({ panels, groups, nodes });

    const result = solveLayout(
      snapshot,
      nodeId("root"),
      { inlineStart: 10, blockStart: 20, inlineSize: 306, blockSize: 104 },
      { splitterSize: 6 },
    );

    expect(result.nodeRects.n1).toEqual({
      inlineStart: 10,
      blockStart: 20,
      inlineSize: 100,
      blockSize: 104,
    });
    expect(result.nodeRects.nested).toEqual({
      inlineStart: 116,
      blockStart: 20,
      inlineSize: 200,
      blockSize: 104,
    });
    expect(result.nodeRects.n2?.blockSize).toBe(49);
    expect(result.nodeRects.n3).toMatchObject({ blockStart: 75, blockSize: 49 });
    expect(result.splitters.map((splitter) => splitter.rect)).toEqual([
      { inlineStart: 110, blockStart: 20, inlineSize: 6, blockSize: 104 },
      { inlineStart: 116, blockStart: 69, inlineSize: 200, blockSize: 6 },
    ]);
    expect(result.diagnostics).toEqual([]);
  });

  it.each(["__proto__", "constructor", "toString"])(
    "retains own group geometry for prototype-sensitive ID %s",
    (id) => {
      const snapshot = createWorkspaceSnapshot({
        panels: [panel("panel")],
        groups: [group(id, ["panel"])],
        nodes: [groupNode("root", id)],
      });
      const bounds = {
        inlineStart: 10,
        blockStart: 20,
        inlineSize: 800,
        blockSize: 600,
      };

      const result = solveLayout(snapshot, nodeId("root"), bounds);

      expect(Object.getPrototypeOf(result.groupRects)).toBe(Object.prototype);
      expect(Object.hasOwn(result.groupRects, id)).toBe(true);
      expect(result.groupRects[id]).toEqual(bounds);
    },
  );

  it("retains own node geometry for a __proto__ node ID", () => {
    const snapshot = createWorkspaceSnapshot({
      panels: [panel("panel")],
      groups: [group("group", ["panel"])],
      nodes: [groupNode("__proto__", "group")],
    });
    const bounds = {
      inlineStart: 10,
      blockStart: 20,
      inlineSize: 800,
      blockSize: 600,
    };

    const result = solveLayout(snapshot, nodeId("__proto__"), bounds);

    expect(Object.getPrototypeOf(result.nodeRects)).toBe(Object.prototype);
    expect(Object.hasOwn(result.nodeRects, "__proto__")).toBe(true);
    expect(result.nodeRects["__proto__"]).toEqual(bounds);
  });

  it.each(["inline", "block"] as const)(
    "replays a %s model resize with the exact preview geometry after canonicalization",
    (axis) => {
      const constraints: PanelConstraints[] = [
        { hardMinInline: 100, hardMinBlock: 100, grow: 2 },
        { hardMinInline: 100, hardMinBlock: 100, grow: 1 },
        { hardMinInline: 100, hardMinBlock: 100, grow: 1 },
      ];
      const nodes: LayoutNode[] = [
        groupNode("n0", "g0"),
        groupNode("n1", "g1"),
        groupNode("n2", "g2"),
        {
          kind: "split",
          id: nodeId("root"),
          axis,
          children: [nodeId("n0"), nodeId("n1"), nodeId("n2")],
          weights: [333_334, 333_333, 333_333],
          collapsedChildIds: [],
        },
      ];
      const snapshot = createWorkspaceSnapshot({
        panels: constraints.map((item, index) => panel(`p${index}`, item)),
        groups: constraints.map((_, index) => group(`g${index}`, [`p${index}`])),
        nodes,
        surfaces: [
          {
            id: surfaceId("main"),
            kind: "main",
            rootNodeId: nodeId("root"),
            capabilities: MAIN_SURFACE_CAPABILITIES,
            maximized: false,
          },
        ],
        activation: { activePanelId: panelId("p0"), activeSurfaceId: surfaceId("main") },
      });
      const bounds = {
        inlineStart: 0,
        blockStart: 0,
        inlineSize: axis === "inline" ? 1000 : 200,
        blockSize: axis === "block" ? 1000 : 200,
      };
      const original = solveLayout(snapshot, nodeId("root"), bounds);
      const descriptor = original.splitters[0]?.resize;
      if (descriptor === undefined) throw new Error("Expected model resize constraints.");
      const sizeKey = axis === "inline" ? "inlineSize" : "blockSize";
      const beforeSize = original.nodeRects.n0?.[sizeKey] ?? 0;
      const weights = resizeAxis(
        descriptor.plan,
        descriptor.beforeIndex,
        descriptor.afterIndex,
        beforeSize + 100,
      );
      const preview = solveLayout(snapshot, nodeId("root"), bounds, {
        splitOverrides: { root: { weights } },
      });
      const result = executeCommand(snapshot, {
        id: commandId(`resize:${axis}`),
        label: "Resize constrained pair",
        origin: "keyboard",
        baseRevision: snapshot.revision,
        command: { type: "resize-split", splitNodeId: nodeId("root"), weights },
      });
      if (!result.ok) throw new Error(result.error.message);
      const committed = solveLayout(result.next, nodeId("root"), bounds);
      expect(committed.nodeRects).toEqual(preview.nodeRects);
      expect(committed.nodeRects.n0?.[sizeKey]).toBe(beforeSize + 100);
      expect(committed.nodeRects.n2).toEqual(original.nodeRects.n2);
      expect(result.next.nodes.byId.root).toMatchObject({ weights });
    },
  );

  it("derives group hard minima from every panel and preference/max from the selection", () => {
    const panels = [
      panel("selected", { hardMinInline: 100, preferredInline: 120, maxInline: 220 }),
      panel("hidden", { hardMinInline: 200 }),
      panel("other"),
    ];
    const groups = [group("g1", ["selected", "hidden"], "selected"), group("g2", ["other"])];
    const nodes: LayoutNode[] = [
      groupNode("n1", "g1"),
      groupNode("n2", "g2"),
      {
        kind: "split",
        id: nodeId("root"),
        axis: "inline",
        children: [nodeId("n1"), nodeId("n2")],
        weights: [1, 1],
        collapsedChildIds: [],
      },
    ];
    const snapshot = createWorkspaceSnapshot({ panels, groups, nodes });

    const result = solveLayout(snapshot, nodeId("root"), {
      inlineStart: 0,
      blockStart: 0,
      inlineSize: 306,
      blockSize: 100,
    });

    expect(result.nodeRects.n1?.inlineSize).toBeGreaterThanOrEqual(200);
    expect(result.nodeRects.n1?.inlineSize).toBeLessThanOrEqual(220);
    const firstRect = result.nodeRects.n1;
    const secondRect = result.nodeRects.n2;
    if (firstRect === undefined || secondRect === undefined) {
      throw new RangeError("Expected both split children to be resolved.");
    }
    expect(firstRect.inlineSize + secondRect.inlineSize + 6).toBe(306);
  });

  it("honors semantic collapsedChildIds before emergency collapse", () => {
    const panels = [panel("p1"), panel("p2"), panel("p3")];
    const groups = [group("g1", ["p1"]), group("g2", ["p2"]), group("g3", ["p3"])];
    const nodes: LayoutNode[] = [
      groupNode("n1", "g1"),
      groupNode("n2", "g2"),
      groupNode("n3", "g3"),
      {
        kind: "split",
        id: nodeId("root"),
        axis: "inline",
        children: [nodeId("n1"), nodeId("n2"), nodeId("n3")],
        weights: [1, 1, 1],
        collapsedChildIds: [nodeId("n2")],
      },
    ];
    const snapshot = createWorkspaceSnapshot({ panels, groups, nodes });

    const result = solveLayout(snapshot, nodeId("root"), {
      inlineStart: 0,
      blockStart: 0,
      inlineSize: 206,
      blockSize: 100,
    });

    expect(result.nodeRects.n1?.inlineSize).toBe(100);
    expect(result.nodeRects.n2?.inlineSize).toBe(0);
    expect(result.nodeRects.n3).toMatchObject({ inlineStart: 106, inlineSize: 100 });
    expect(result.collapsedNodeIds).toEqual(["n2"]);
    expect(result.splitters).toHaveLength(1);
  });

  it("propagates the tightest finite cross-axis maximum through nested splits", () => {
    const panels = [panel("p1"), panel("p2", { maxInline: 80 }), panel("p3")];
    const groups = [group("g1", ["p1"]), group("g2", ["p2"]), group("g3", ["p3"])];
    const leaves = [groupNode("n1", "g1"), groupNode("n2", "g2"), groupNode("n3", "g3")];
    const nested: LayoutNode = {
      kind: "split",
      id: nodeId("nested"),
      axis: "block",
      children: [nodeId("n2"), nodeId("n3")],
      weights: [1, 1],
      collapsedChildIds: [],
    };
    const root: LayoutNode = {
      kind: "split",
      id: nodeId("root"),
      axis: "inline",
      children: [nodeId("n1"), nodeId("nested")],
      weights: [1, 1],
      collapsedChildIds: [],
    };
    const snapshot = createWorkspaceSnapshot({
      panels,
      groups,
      nodes: [...leaves, nested, root],
    });

    const result = solveLayout(snapshot, root.id, {
      inlineStart: 0,
      blockStart: 0,
      inlineSize: 206,
      blockSize: 106,
    });

    expect(result.nodeRects.nested?.inlineSize).toBe(80);
    expect(result.nodeRects.n1?.inlineSize).toBe(120);
    expect(result.diagnostics).toEqual([]);
  });

  it("reports malformed cycles instead of recursing forever", () => {
    const root: LayoutNode = {
      kind: "split",
      id: nodeId("root"),
      axis: "inline",
      children: [nodeId("root")],
      weights: [1],
      collapsedChildIds: [],
    };
    const snapshot = createWorkspaceSnapshot({ nodes: [root] });

    const result = solveLayout(snapshot, nodeId("root"), {
      inlineStart: 0,
      blockStart: 0,
      inlineSize: 100,
      blockSize: 100,
    });

    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "LAYOUT_CYCLE")).toBe(true);
  });

  it("is deterministic and conserves flat split geometry across generated workloads", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 100 }), { minLength: 2, maxLength: 12 }),
        fc.integer({ min: 12, max: 2_000 }),
        fc.integer({ min: 0, max: 12 }),
        (weights, requestedWidth, splitterSize) => {
          const count = weights.length;
          const width = Math.max(requestedWidth, splitterSize * (count - 1));
          const panels = weights.map((_, index) => panel(`p${index}`));
          const groups = weights.map((_, index) => group(`g${index}`, [`p${index}`]));
          const leaves = weights.map((_, index) => groupNode(`n${index}`, `g${index}`));
          const root: LayoutNode = {
            kind: "split",
            id: nodeId("root"),
            axis: "inline",
            children: leaves.map((leaf) => leaf.id),
            weights,
            collapsedChildIds: [],
          };
          const snapshot = createWorkspaceSnapshot({ panels, groups, nodes: [...leaves, root] });
          const bounds = { inlineStart: 0, blockStart: 0, inlineSize: width, blockSize: 100 };
          const first = solveLayout(snapshot, nodeId("root"), bounds, { splitterSize });
          const second = solveLayout(snapshot, nodeId("root"), bounds, { splitterSize });
          const childTotal = leaves.reduce(
            (total, leaf) => total + (first.nodeRects[String(leaf.id)]?.inlineSize ?? 0),
            0,
          );
          const splitterTotal = first.splitters.reduce(
            (total, splitter) => total + splitter.rect.inlineSize,
            0,
          );

          expect(second).toEqual(first);
          expect(childTotal + splitterTotal).toBe(width);
          expect(first.nodeRects.root?.inlineSize).toBe(width);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("uses speculative weights and collapse state without mutating committed topology", () => {
    const panels = [panel("p1"), panel("p2"), panel("p3")];
    const groups = [group("g1", ["p1"]), group("g2", ["p2"]), group("g3", ["p3"])];
    const leaves = [groupNode("n1", "g1"), groupNode("n2", "g2"), groupNode("n3", "g3")];
    const root: LayoutNode = {
      kind: "split",
      id: nodeId("root"),
      axis: "inline",
      children: leaves.map((leaf) => leaf.id),
      weights: [1, 1, 1],
      collapsedChildIds: [],
    };
    const snapshot = createWorkspaceSnapshot({ panels, groups, nodes: [...leaves, root] });
    const result = solveLayout(
      snapshot,
      root.id,
      { inlineStart: 0, blockStart: 0, inlineSize: 606, blockSize: 100 },
      {
        splitterSize: 6,
        splitOverrides: {
          root: { weights: [1, 2, 2], collapsedChildIds: ["n2"] },
        },
      },
    );

    expect(result.nodeRects.n1?.inlineSize).toBe(200);
    expect(result.nodeRects.n2?.inlineSize).toBe(0);
    expect(result.nodeRects.n3?.inlineSize).toBe(400);
    expect(result.collapsedNodeIds).toEqual(["n2"]);
    expect(root.weights).toEqual([1, 1, 1]);
    expect(root.collapsedChildIds).toEqual([]);
  });

  it("keeps weight changes monotonic when preferred sizes exceed the viewport", () => {
    const panels = [panel("p1", { preferredInline: 400 }), panel("p2", { preferredInline: 400 })];
    const groups = [group("g1", ["p1"]), group("g2", ["p2"])];
    const leaves = [groupNode("n1", "g1"), groupNode("n2", "g2")];
    const root: LayoutNode = {
      kind: "split",
      id: nodeId("root"),
      axis: "inline",
      children: leaves.map((leaf) => leaf.id),
      weights: [1, 1],
      collapsedChildIds: [],
    };
    const snapshot = createWorkspaceSnapshot({ panels, groups, nodes: [...leaves, root] });
    const bounds = { inlineStart: 0, blockStart: 0, inlineSize: 606, blockSize: 100 };
    const baseline = solveLayout(snapshot, root.id, bounds);
    const increased = solveLayout(snapshot, root.id, bounds, {
      splitOverrides: { root: { weights: [2, 1] } },
    });

    expect(increased.nodeRects.n1?.inlineSize).toBeGreaterThan(
      baseline.nodeRects.n1?.inlineSize ?? 0,
    );
    expect(increased.nodeRects.n2?.inlineSize).toBeLessThan(baseline.nodeRects.n2?.inlineSize ?? 0);
  });

  it("tracks a requested 100 pixel splitter move even when preferred sizes fit", () => {
    const panels = [panel("p1", { preferredInline: 320 }), panel("p2", { preferredInline: 320 })];
    const groups = [group("g1", ["p1"]), group("g2", ["p2"])];
    const leaves = [groupNode("n1", "g1"), groupNode("n2", "g2")];
    const root: LayoutNode = {
      kind: "split",
      id: nodeId("root"),
      axis: "inline",
      children: leaves.map((leaf) => leaf.id),
      weights: [500_000, 500_000],
      collapsedChildIds: [],
    };
    const snapshot = createWorkspaceSnapshot({ panels, groups, nodes: [...leaves, root] });
    const bounds = { inlineStart: 0, blockStart: 0, inlineSize: 1_006, blockSize: 100 };
    const baseline = solveLayout(snapshot, root.id, bounds);
    const moved = solveLayout(snapshot, root.id, bounds, {
      splitOverrides: { root: { weights: [600_000, 400_000] } },
    });

    expect(baseline.nodeRects.n1?.inlineSize).toBe(500);
    expect(moved.nodeRects.n1?.inlineSize).toBe(600);
    expect(moved.nodeRects.n2?.inlineSize).toBe(400);
  });

  it("ignores malformed speculative overrides with an explicit diagnostic", () => {
    const panels = [panel("p1"), panel("p2")];
    const groups = [group("g1", ["p1"]), group("g2", ["p2"])];
    const leaves = [groupNode("n1", "g1"), groupNode("n2", "g2")];
    const root: LayoutNode = {
      kind: "split",
      id: nodeId("root"),
      axis: "inline",
      children: leaves.map((leaf) => leaf.id),
      weights: [1, 1],
      collapsedChildIds: [],
    };
    const snapshot = createWorkspaceSnapshot({ panels, groups, nodes: [...leaves, root] });
    const bounds = { inlineStart: 0, blockStart: 0, inlineSize: 206, blockSize: 100 };
    const baseline = solveLayout(snapshot, root.id, bounds);
    const malformed = solveLayout(snapshot, root.id, bounds, {
      splitOverrides: { root: { weights: [1, -1, 2], collapsedChildIds: ["missing"] } },
    });

    expect(malformed.nodeRects).toEqual(baseline.nodeRects);
    expect(malformed.diagnostics.filter((item) => item.code === "INVALID_OVERRIDE")).toHaveLength(
      2,
    );
  });

  it("uses preferred aspect ratio as a soft allocation target when cross-size is known", () => {
    const panels = [
      panel("aspect", { preferredAspectRatio: 2, maxInline: 200 }),
      panel("remainder"),
    ];
    const groups = [group("g1", ["aspect"]), group("g2", ["remainder"])];
    const leaves = [groupNode("n1", "g1"), groupNode("n2", "g2")];
    const root: LayoutNode = {
      kind: "split",
      id: nodeId("root"),
      axis: "inline",
      children: leaves.map((leaf) => leaf.id),
      weights: [1, 1],
      collapsedChildIds: [],
    };
    const snapshot = createWorkspaceSnapshot({ panels, groups, nodes: [...leaves, root] });
    const result = solveLayout(snapshot, root.id, {
      inlineStart: 0,
      blockStart: 0,
      inlineSize: 306,
      blockSize: 100,
    });

    expect(result.nodeRects.n1?.inlineSize).toBe(200);
    expect(result.nodeRects.n2?.inlineSize).toBe(100);
    expect(result.diagnostics).toEqual([]);
  });

  it("sanitizes every bound and splitter input to finite integer geometry", () => {
    const panelRecord = panel("p1");
    const groupRecord = group("g1", ["p1"]);
    const leaf = groupNode("n1", "g1");
    const snapshot = createWorkspaceSnapshot({
      panels: [panelRecord],
      groups: [groupRecord],
      nodes: [leaf],
    });
    const result = solveLayout(
      snapshot,
      leaf.id,
      {
        inlineStart: Number.NaN,
        blockStart: 1.4,
        inlineSize: Number.POSITIVE_INFINITY,
        blockSize: -10,
      },
      { splitterSize: 2.5 },
    );

    expect(result.nodeRects.n1).toEqual({
      inlineStart: 0,
      blockStart: 1,
      inlineSize: 0,
      blockSize: 0,
    });
    expect(result.diagnostics.map((item) => item.code)).toEqual(
      expect.arrayContaining(["INVALID_BOUNDS", "INVALID_SPLITTER_SIZE"]),
    );
    expect(
      Object.values(result.nodeRects)
        .flatMap((rect) => Object.values(rect))
        .every(Number.isFinite),
    ).toBe(true);
  });
});
