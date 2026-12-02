import { describe, expect, it, vi } from "vitest";
import type { ResolvedLayout } from "@panefold/geometry";

import {
  createPanelDropCandidates,
  createPanelDropRequest,
  hitTestPanelDropCandidates,
  panelsForGroup,
  planPanelDrop,
  subtreeContainsNode,
  surfaceLayoutBoundsForNode,
  type DeferredPanelDropCandidate,
} from "../src/panel-drop";
import type {
  WorkspacePanelDropPlanContext,
  WorkspacePanelDropRequest,
  WorkspaceProjection,
} from "../src/types";

const targetRect = Object.freeze({
  inlineStart: 400,
  blockStart: 20,
  inlineSize: 400,
  blockSize: 300,
});

const projection: WorkspaceProjection = {
  revision: "7",
  rootNodeId: "root",
  nodes: {
    root: {
      kind: "split",
      id: "root",
      axis: "inline",
      childIds: ["left-node", "right-node"],
      weights: [1, 1],
    },
    "left-node": { kind: "group", id: "left-node", groupId: "left" },
    "right-node": { kind: "group", id: "right-node", groupId: "right" },
  },
  groups: {
    left: {
      id: "left",
      panelIds: ["alpha", "beta"],
      selectedPanelId: "alpha",
      label: "Left",
    },
    right: { id: "right", panelIds: ["gamma"], selectedPanelId: "gamma", label: "Right" },
  },
  panels: {
    alpha: { id: "alpha", type: "fixture", title: "Alpha" },
    beta: { id: "beta", type: "fixture", title: "Beta" },
    gamma: { id: "gamma", type: "fixture", title: "Gamma" },
  },
  activePanelId: "alpha",
};

const layout: ResolvedLayout = {
  rootNodeId: "root",
  nodeRects: {
    root: { inlineStart: 0, blockStart: 20, inlineSize: 800, blockSize: 300 },
    "left-node": { inlineStart: 0, blockStart: 20, inlineSize: 394, blockSize: 300 },
    "right-node": targetRect,
  },
  groupRects: {
    left: { inlineStart: 0, blockStart: 20, inlineSize: 394, blockSize: 300 },
    right: targetRect,
  },
  splitters: [],
  collapsedNodeIds: [],
  diagnostics: [],
};

describe("panel drop geometry", () => {
  it("ignores inherited panels, nodes, and root geometry", () => {
    const missingPanelGroup = {
      id: "left",
      panelIds: ["constructor"],
      selectedPanelId: "constructor",
    };
    const missingPanel: WorkspaceProjection = {
      ...projection,
      groups: { ...projection.groups, left: missingPanelGroup },
      panels: {},
    };
    expect(
      createPanelDropRequest(missingPanel, "constructor", "right", "right-node", {
        kind: "center",
        ratio: 1,
      }),
    ).toBeUndefined();
    expect(panelsForGroup(missingPanel, missingPanelGroup)).toEqual([]);

    const missingRootLayout: ResolvedLayout = {
      ...layout,
      rootNodeId: "constructor",
      nodeRects: {},
    };
    expect(
      createPanelDropCandidates(
        projection,
        missingRootLayout,
        "alpha",
        "ltr",
        0.25,
        0.5,
        6,
        undefined,
        exactFixturePlanner,
      ),
    ).toEqual([]);
    const request = createPanelDropRequest(projection, "alpha", "right", "right-node", {
      kind: "center",
      ratio: 1,
    });
    expect(
      request === undefined
        ? undefined
        : planPanelDrop(exactFixturePlanner, request, targetRect, missingRootLayout, 6),
    ).toBeUndefined();
    expect(subtreeContainsNode({ ...projection, nodes: {} }, "constructor", "missing")).toBe(false);
    expect(surfaceLayoutBoundsForNode(projection, missingRootLayout, "missing")).toBeUndefined();
  });

  it("rejects inherited target groups in direct requests and candidate planning", () => {
    expect(
      createPanelDropRequest(projection, "alpha", "constructor", "right-node", {
        kind: "center",
        ratio: 1,
      }),
    ).toBeUndefined();

    const missingTarget: WorkspaceProjection = {
      ...projection,
      nodes: {
        ...projection.nodes,
        "right-node": { kind: "group", id: "right-node", groupId: "constructor" },
      },
    };
    const missingTargetLayout: ResolvedLayout = {
      ...layout,
      groupRects: { ...layout.groupRects, constructor: targetRect },
    };

    const candidates = createPanelDropCandidates(
      missingTarget,
      missingTargetLayout,
      "alpha",
      "ltr",
      0.25,
      0.5,
      6,
      undefined,
      exactFixturePlanner,
    );
    expect(
      candidates.every((candidate) => candidate.request.targetGroup.id !== "constructor"),
    ).toBe(true);
  });

  it("uses a compact center hit zone but previews the complete destination group", () => {
    const candidates = createPanelDropCandidates(
      projection,
      layout,
      "alpha",
      "ltr",
      0.25,
      0.5,
      6,
      undefined,
      exactFixturePlanner,
    );
    const center = candidates.find((candidate) => candidate.id === "center:right-node");

    expect(center?.hitRect).toEqual({
      inlineStart: 500,
      blockStart: 95,
      inlineSize: 200,
      blockSize: 150,
    });
    expect(center?.previewRect).toEqual(targetRect);
    expect(center?.previewRect).not.toEqual(center?.hitRect);
  });

  it("previews the committed half pane across the target's full cross-axis extent", () => {
    const candidates = createPanelDropCandidates(
      projection,
      layout,
      "alpha",
      "ltr",
      0.25,
      0.5,
      6,
      undefined,
      exactFixturePlanner,
    );
    const edge = candidates.find((candidate) => candidate.id === "edge:right-node:inline-start");

    expect(edge?.hitRect).toEqual({
      inlineStart: 400,
      blockStart: 95,
      inlineSize: 100,
      blockSize: 150,
    });
    // 400px total - 6px committed splitter = 394px content, split evenly.
    expect(edge?.previewRect).toEqual({
      inlineStart: 400,
      blockStart: 20,
      inlineSize: 197,
      blockSize: 300,
    });
  });

  it("prefers an application-planned preview paired with the exact retained command", () => {
    const command = Object.freeze({ type: "planned-drop", nonce: "same-command" });
    const previewRect = Object.freeze({
      inlineStart: 400,
      blockStart: 20,
      inlineSize: 231,
      blockSize: 300,
    });
    const candidates = createPanelDropCandidates(
      projection,
      layout,
      "alpha",
      "ltr",
      0.25,
      0.5,
      6,
      undefined,
      (request) =>
        request.target.kind === "edge" && request.target.edge === "inline-start"
          ? Object.freeze({ command, previewRect })
          : undefined,
    );
    const edge = candidates.find((candidate) => candidate.id === "edge:right-node:inline-start");

    expect(edge?.previewRect).toEqual(previewRect);
    expect(edge?.plan?.command).toBe(command);
    expect(Object.isFrozen(edge?.plan)).toBe(true);
    expect(Object.isFrozen(edge?.previewRect)).toBe(true);
  });

  it("fails closed for thrown, non-finite, negative, and out-of-bounds plans", () => {
    for (const planner of [
      () => {
        throw new Error("fixture planner failed");
      },
      () => ({ command: "bad", previewRect: { ...targetRect, inlineSize: Number.NaN } }),
      () => ({ command: "bad", previewRect: { ...targetRect, blockSize: -1 } }),
      () => ({
        command: "bad",
        previewRect: { ...targetRect, inlineStart: 799, inlineSize: 2 },
      }),
    ]) {
      expect(
        createPanelDropCandidates(
          projection,
          layout,
          "alpha",
          "ltr",
          0.25,
          0.5,
          6,
          undefined,
          planner,
        ),
      ).toEqual([]);
    }
  });

  it("plans floating targets against their containing surface instead of the main root", () => {
    const floatingSurfaceRect = {
      inlineStart: 840,
      blockStart: 70,
      inlineSize: 280,
      blockSize: 190,
    };
    const floatingTarget = { ...floatingSurfaceRect, inlineSize: 137 };
    const floatingSibling = { ...floatingSurfaceRect, inlineStart: 983, inlineSize: 137 };
    const floatingProjection: WorkspaceProjection = {
      ...projection,
      nodes: {
        ...projection.nodes,
        "floating-root": {
          kind: "split",
          id: "floating-root",
          axis: "inline",
          childIds: ["floating-node", "floating-sibling-node"],
          weights: [1, 1],
        },
        "floating-node": { kind: "group", id: "floating-node", groupId: "floating" },
        "floating-sibling-node": {
          kind: "group",
          id: "floating-sibling-node",
          groupId: "floating-sibling",
        },
      },
      groups: {
        ...projection.groups,
        floating: {
          id: "floating",
          panelIds: ["delta"],
          selectedPanelId: "delta",
          label: "Floating",
        },
        "floating-sibling": {
          id: "floating-sibling",
          panelIds: ["epsilon"],
          selectedPanelId: "epsilon",
          label: "Floating sibling",
        },
      },
      panels: {
        ...projection.panels,
        delta: { id: "delta", type: "fixture", title: "Delta" },
        epsilon: { id: "epsilon", type: "fixture", title: "Epsilon" },
      },
      floatingSurfaces: [
        {
          id: "surface:floating",
          rootNodeId: "floating-root",
          bounds: { x: 840, y: 36, width: 280, height: 224 },
          maximized: false,
        },
      ],
    };
    const floatingLayout: ResolvedLayout = {
      ...layout,
      nodeRects: {
        ...layout.nodeRects,
        "floating-root": floatingSurfaceRect,
        "floating-node": floatingTarget,
        "floating-sibling-node": floatingSibling,
      },
      groupRects: {
        ...layout.groupRects,
        floating: floatingTarget,
        "floating-sibling": floatingSibling,
      },
    };
    let receivedBounds: WorkspacePanelDropPlanContext["bounds"] | undefined;
    const candidates = createPanelDropCandidates(
      floatingProjection,
      floatingLayout,
      "alpha",
      "ltr",
      0.25,
      0.5,
      6,
      undefined,
      (request, context) => {
        if (request.targetGroup.id !== "floating" || request.target.kind !== "center") {
          return undefined;
        }
        receivedBounds = context.bounds;
        return { command: "float-drop", previewRect: context.targetRect };
      },
    );

    expect(candidates.find((candidate) => candidate.id === "center:floating-node")).toBeTruthy();
    expect(receivedBounds).toEqual(floatingSurfaceRect);
    expect(receivedBounds).not.toEqual(floatingTarget);
    expect(receivedBounds).not.toEqual(layout.nodeRects[layout.rootNodeId]);
  });

  it("delivers frozen revision-bound request and geometry context to application policy", () => {
    let receivedRequest: WorkspacePanelDropRequest | undefined;
    let receivedContext: WorkspacePanelDropPlanContext | undefined;
    createPanelDropCandidates(
      projection,
      layout,
      "alpha",
      "ltr",
      0.25,
      0.5,
      6,
      undefined,
      (request, context) => {
        receivedRequest ??= request;
        receivedContext ??= context;
        return { command: "planned", previewRect: context.targetRect };
      },
    );

    expect(receivedRequest?.revision).toBe("7");
    expect(Object.isFrozen(receivedRequest)).toBe(true);
    expect(Object.isFrozen(receivedRequest?.sourceGroup.panelIds)).toBe(true);
    expect(Object.isFrozen(receivedContext)).toBe(true);
    expect(Object.isFrozen(receivedContext?.bounds)).toBe(true);
    expect(Object.isFrozen(receivedContext?.targetRect)).toBe(true);
    expect(receivedContext?.splitterSize).toBe(6);
  });
});

function exactFixturePlanner(
  request: WorkspacePanelDropRequest,
  context: WorkspacePanelDropPlanContext,
) {
  const previewRect =
    request.target.kind === "center"
      ? context.targetRect
      : request.target.edge === "inline-start"
        ? { ...context.targetRect, inlineSize: 197 }
        : request.target.edge === "inline-end"
          ? { ...context.targetRect, inlineStart: 603, inlineSize: 197 }
          : request.target.edge === "block-start"
            ? { ...context.targetRect, blockSize: 147 }
            : { ...context.targetRect, blockStart: 173, blockSize: 147 };
  return { command: { type: "planned-drop", request }, previewRect };
}

describe("editor-style planned panel destinations", () => {
  it("defers center and edge plans until their first hit and preserves eager results", () => {
    const eager = vi.fn(exactFixturePlanner);
    const deferred = vi.fn(exactFixturePlanner);
    const centers: DeferredPanelDropCandidate<ReturnType<typeof exactFixturePlanner>["command"]>[] =
      [];
    const edges: DeferredPanelDropCandidate<ReturnType<typeof exactFixturePlanner>["command"]>[] =
      [];
    const candidates = createPanelDropCandidates(
      projection,
      layout,
      "alpha",
      "ltr",
      undefined,
      undefined,
      undefined,
      undefined,
      eager,
      {},
      undefined,
      { planner: deferred, centers, edges },
    );
    expect(candidates).toEqual([]);
    expect(eager).not.toHaveBeenCalled();
    expect(centers).toHaveLength(1);
    expect(centers[0]?.label).toBeDefined();
    expect(edges).toHaveLength(8);
    expect(deferred).not.toHaveBeenCalled();
    const targets = [...candidates, ...centers, ...edges];

    const center = hitTestPanelDropCandidates(targets, { inline: 600, block: 170 });
    expect(center?.id).toBe("center:right-node");
    expect(center?.previewRect).toBe(center?.plan.previewRect);
    expect(deferred).toHaveBeenCalledTimes(1);
    expect(hitTestPanelDropCandidates(targets, { inline: 600, block: 170 })).toBe(center);
    expect(hitTestPanelDropCandidates(targets, { inline: 401, block: 170 }, false)).toBe(center);
    expect(deferred).toHaveBeenCalledTimes(1);

    const point = { inline: 401, block: 170 };
    const hit = hitTestPanelDropCandidates(targets, point);
    expect(hit?.id).toBe("edge:right-node:inline-start");
    expect(hitTestPanelDropCandidates(targets, point)).toBe(hit);
    expect(deferred).toHaveBeenCalledTimes(2);

    const reference = createPanelDropCandidates(
      projection,
      layout,
      "alpha",
      "ltr",
      undefined,
      undefined,
      undefined,
      undefined,
      exactFixturePlanner,
    );
    for (const inline of [1, 190, 390, 401, 460, 600, 799]) {
      for (const block of [21, 170, 319]) {
        for (const split of [false, true]) {
          expect(hitTestPanelDropCandidates(targets, { inline, block }, split)).toEqual(
            hitTestPanelDropCandidates(reference, { inline, block }, split),
          );
        }
      }
    }
  });

  it("caches rejected center plans and never falls back to another operation", () => {
    const deferred = vi.fn(
      (request: WorkspacePanelDropRequest, context: WorkspacePanelDropPlanContext) =>
        request.target.kind === "center" ? undefined : exactFixturePlanner(request, context),
    );
    const centers: DeferredPanelDropCandidate<ReturnType<typeof exactFixturePlanner>["command"]>[] =
      [];
    const edges: DeferredPanelDropCandidate<ReturnType<typeof exactFixturePlanner>["command"]>[] =
      [];
    createPanelDropCandidates(
      projection,
      layout,
      "alpha",
      "ltr",
      undefined,
      undefined,
      undefined,
      undefined,
      deferred,
      {},
      undefined,
      { planner: deferred, centers, edges },
    );
    const targets = [...centers, ...edges];
    const centerPoint = { inline: 600, block: 170 };
    expect(hitTestPanelDropCandidates(targets, centerPoint)).toBeUndefined();
    expect(hitTestPanelDropCandidates(targets, centerPoint)).toBeUndefined();
    expect(deferred).toHaveBeenCalledTimes(1);
    expect(hitTestPanelDropCandidates(targets, { inline: 401, block: 170 })?.id).toBe(
      "edge:right-node:inline-start",
    );
    expect(deferred).toHaveBeenCalledTimes(2);
  });

  it("defers center planning for retained empty groups without adding empty-group edges", () => {
    const right = projection.groups.right;
    if (right === undefined) throw new Error("Expected the right group fixture");
    const emptyProjection: WorkspaceProjection = {
      ...projection,
      groups: {
        ...projection.groups,
        right: { ...right, panelIds: [], selectedPanelId: "" },
      },
    };
    const deferred = vi.fn(exactFixturePlanner);
    const centers: DeferredPanelDropCandidate<ReturnType<typeof exactFixturePlanner>["command"]>[] =
      [];
    const edges: DeferredPanelDropCandidate<ReturnType<typeof exactFixturePlanner>["command"]>[] =
      [];
    const candidates = createPanelDropCandidates(
      emptyProjection,
      layout,
      "alpha",
      "ltr",
      undefined,
      undefined,
      undefined,
      undefined,
      deferred,
      {},
      undefined,
      { planner: deferred, centers, edges },
    );
    expect(candidates).toEqual([]);
    expect(centers).toHaveLength(1);
    expect(edges).toHaveLength(4);
    expect(edges.some((candidate) => candidate.request.targetGroup.id === "right")).toBe(false);
    expect(deferred).not.toHaveBeenCalled();
    expect(hitTestPanelDropCandidates(centers, { inline: 600, block: 170 })?.id).toBe(
      "center:right-node",
    );
    expect(deferred).toHaveBeenCalledTimes(1);
  });

  it("caches rejected edge hits and never falls back to the center action", () => {
    const deferred = vi.fn(
      (request: WorkspacePanelDropRequest, context: WorkspacePanelDropPlanContext) =>
        request.target.kind === "center" ? exactFixturePlanner(request, context) : undefined,
    );
    const centers: DeferredPanelDropCandidate<ReturnType<typeof exactFixturePlanner>["command"]>[] =
      [];
    const edges: DeferredPanelDropCandidate<ReturnType<typeof exactFixturePlanner>["command"]>[] =
      [];
    createPanelDropCandidates(
      projection,
      layout,
      "alpha",
      "ltr",
      undefined,
      undefined,
      undefined,
      undefined,
      exactFixturePlanner,
      {},
      undefined,
      { planner: deferred, centers, edges },
    );
    const targets = [...centers, ...edges];
    const point = { inline: 401, block: 170 };
    expect(hitTestPanelDropCandidates(targets, point)).toBeUndefined();
    expect(hitTestPanelDropCandidates(targets, point)).toBeUndefined();
    expect(deferred).toHaveBeenCalledTimes(1);
    expect(hitTestPanelDropCandidates(targets, { inline: 600, block: 170 })?.id).toBe(
      "center:right-node",
    );
    expect(deferred).toHaveBeenCalledTimes(2);
  });

  it("uses a 10% edge band and preserves the exact preview and command", () => {
    const candidates = createPanelDropCandidates(
      projection,
      layout,
      "alpha",
      "ltr",
      undefined,
      undefined,
      undefined,
      undefined,
      exactFixturePlanner,
    );
    const merge = hitTestPanelDropCandidates(candidates, { inline: 460, block: 170 });
    expect(merge?.id).toBe("center:right-node");
    expect(merge?.previewRect).toBe(merge?.plan.previewRect);
    const corner = hitTestPanelDropCandidates(candidates, { inline: 480, block: 21 });
    expect(corner?.id).toBe("edge:right-node:inline-start");
    expect(corner?.previewRect).toBe(corner?.plan.previewRect);
  });

  it("does not fall back to a different operation when the intended split is rejected", () => {
    const candidates = createPanelDropCandidates(
      projection,
      layout,
      "alpha",
      "ltr",
      undefined,
      undefined,
      undefined,
      undefined,
      (request, context) =>
        request.target.kind === "center" ? exactFixturePlanner(request, context) : undefined,
    );
    expect(hitTestPanelDropCandidates(candidates, { inline: 401, block: 170 })).toBeUndefined();
    expect(hitTestPanelDropCandidates(candidates, { inline: 600, block: 170 })?.id).toBe(
      "center:right-node",
    );
  });

  it("keeps the source group's sole panel a non-destination", () => {
    const candidates = createPanelDropCandidates(
      projection,
      layout,
      "gamma",
      "ltr",
      undefined,
      undefined,
      undefined,
      undefined,
      exactFixturePlanner,
    );
    expect(hitTestPanelDropCandidates(candidates, { inline: 600, block: 170 })).toBeUndefined();
    expect(hitTestPanelDropCandidates(candidates, { inline: 401, block: 170 })).toBeUndefined();
  });

  it("never drops through a floating source or a foreground rejected destination", () => {
    const floatingRect = { inlineStart: 500, blockStart: 80, inlineSize: 200, blockSize: 200 };
    const floatingProjection: WorkspaceProjection = {
      ...projection,
      nodes: { ...projection.nodes, float: { id: "float", kind: "group", groupId: "floating" } },
      groups: {
        ...projection.groups,
        floating: { id: "floating", panelIds: ["delta"], selectedPanelId: "delta" },
      },
      panels: { ...projection.panels, delta: { id: "delta", type: "fixture", title: "Delta" } },
      floatingSurfaces: [
        {
          id: "surface",
          rootNodeId: "float",
          bounds: { x: 500, y: 46, width: 200, height: 234 },
          maximized: false,
        },
      ],
    };
    const floatingLayout: ResolvedLayout = {
      ...layout,
      nodeRects: { ...layout.nodeRects, float: floatingRect },
      groupRects: { ...layout.groupRects, floating: floatingRect },
    };
    for (const panel of ["alpha", "delta"]) {
      const candidates = createPanelDropCandidates(
        floatingProjection,
        floatingLayout,
        panel,
        "ltr",
        undefined,
        undefined,
        undefined,
        undefined,
        (request, context) =>
          request.targetGroup.id === "floating" ? undefined : exactFixturePlanner(request, context),
        {
          floating: {
            contentRect: floatingRect,
            headerRects: [{ ...floatingRect, blockStart: 46, blockSize: 34 }],
          },
        },
      );
      expect(hitTestPanelDropCandidates(candidates, { inline: 600, block: 170 })).toBeUndefined();
      expect(hitTestPanelDropCandidates(candidates, { inline: 600, block: 60 })).toBeUndefined();
      expect(hitTestPanelDropCandidates(candidates, { inline: 460, block: 170 })?.id).toBe(
        "center:right-node",
      );
    }
  });
});
