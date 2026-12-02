import {
  containsPoint,
  createDropTargets,
  type LogicalPoint,
  type LogicalRect,
  type ResolvedLayout,
} from "@panefold/geometry";

import type {
  WorkspaceDirection,
  WorkspaceDropBehavior,
  WorkspaceGroupView,
  WorkspaceLogicalEdge,
  WorkspacePanelDropRequest,
  WorkspacePanelDropPlan,
  WorkspacePanelDropPlanContext,
  WorkspacePanelView,
  WorkspaceProjection,
} from "./types";
import type { WorkspacePhysicalEdge } from "./messages";
import { getOwnRecordValue } from "./record";
import {
  createEditorDropArea,
  hitTestEditorDropArea,
  type EditorDropArea,
  type MeasuredDropGroup,
} from "./drop-target";

export interface PanelDropLabels {
  readonly movedPanelTo: (values: { readonly title: string; readonly group: string }) => string;
  readonly splitPanel: (values: {
    readonly title: string;
    readonly edge: WorkspacePhysicalEdge;
    readonly group: string;
  }) => string;
}

export interface PanelDropCandidate<TCommand = unknown> {
  readonly id: string;
  readonly label: string;
  /** Legacy rectangular zone; dropArea is authoritative for editor-style hit tests. */
  readonly hitRect: LogicalRect;
  /** Application-planned commit geometry. */
  readonly previewRect: LogicalRect;
  readonly request: WorkspacePanelDropRequest;
  /** Exact application command retained from the same plan that made the preview. */
  readonly plan: WorkspacePanelDropPlan<TCommand>;
  /** Retained empty destinations sit above overlapping ordinary acquisition zones. */
  readonly acquisitionPriority: number;
  readonly dropArea?: EditorDropArea;
  readonly occlusionRects?: readonly LogicalRect[];
}

/** Geometry captured at pointer-down; resolve a pure center or edge plan only on its first hit. */
export interface DeferredPanelDropCandidate<TCommand> extends Omit<
  PanelDropCandidate<TCommand>,
  "label" | "plan" | "previewRect"
> {
  /** Center candidates expose their label before their plan is resolved. */
  readonly label?: string;
  readonly resolve: () => PanelDropCandidate<TCommand> | undefined;
}

interface DeferredPanelDropPlans<TCommand> {
  readonly planner: NonNullable<Parameters<typeof planPanelDrop<TCommand>>[0]>;
  readonly centers: DeferredPanelDropCandidate<TCommand>[];
  readonly edges: DeferredPanelDropCandidate<TCommand>[];
}

/**
 * A retained empty group has no panel constraints and can legitimately solve
 * down to a sliver. Keep its view-only acquisition target usable without
 * changing committed topology or persisted weights.
 */
export function emptyGroupAcquisitionRect(
  group: WorkspaceGroupView,
  rect: LogicalRect,
  bounds: LogicalRect,
  minimumSize = 96,
): LogicalRect {
  if (group.panelIds.length > 0) return rect;
  return {
    ...expandAxis(
      rect.inlineStart,
      rect.inlineSize,
      bounds.inlineStart,
      bounds.inlineSize,
      minimumSize,
    ),
    ...expandBlockAxis(
      rect.blockStart,
      rect.blockSize,
      bounds.blockStart,
      bounds.blockSize,
      minimumSize,
    ),
  };
}

export function createPanelDropRequest(
  projection: WorkspaceProjection,
  panelId: string,
  targetGroupId: string,
  targetNodeId: string,
  target: WorkspacePanelDropRequest["target"],
): WorkspacePanelDropRequest | undefined {
  const panel = getOwnRecordValue(projection.panels, panelId);
  const sourceGroup = groupForPanel(projection, panelId);
  const targetGroup = getOwnRecordValue(projection.groups, targetGroupId);
  if (panel === undefined || sourceGroup === undefined || targetGroup === undefined) {
    return undefined;
  }

  return freezeDropRequest({
    revision: projection.revision,
    panel,
    sourceGroup,
    sourcePanels: panelsForGroup(projection, sourceGroup),
    targetGroup,
    targetPanels: panelsForGroup(projection, targetGroup),
    targetNodeId,
    target,
  });
}

export function createPanelDropCandidates<TCommand = unknown>(
  projection: WorkspaceProjection,
  layout: ResolvedLayout,
  panelId: string,
  direction: WorkspaceDirection,
  edgeRatio = 0.1,
  splitRatio = 0.5,
  splitterSize = 6,
  labels: PanelDropLabels = DEFAULT_PANEL_DROP_LABELS,
  planDrop?: (
    request: WorkspacePanelDropRequest,
    context: WorkspacePanelDropPlanContext,
  ) => WorkspacePanelDropPlan<TCommand> | undefined,
  measuredGroups: Readonly<Record<string, MeasuredDropGroup>> = {},
  behavior?: WorkspaceDropBehavior,
  deferredPlans?: DeferredPanelDropPlans<TCommand>,
): readonly PanelDropCandidate<TCommand>[] {
  const sourceGroup = groupForPanel(projection, panelId);
  if (sourceGroup === undefined) return [];
  const bounds = getOwnRecordValue(layout.nodeRects, layout.rootNodeId);
  if (bounds === undefined) return [];
  const candidates: PanelDropCandidate<TCommand>[] = [];

  for (const node of Object.values(projection.nodes)) {
    if (node.kind !== "group") continue;
    const group = getOwnRecordValue(projection.groups, node.groupId);
    const rect = getOwnRecordValue(layout.groupRects, node.groupId);
    if (group === undefined || rect === undefined) {
      continue;
    }

    const targetSurfaceBounds = surfaceLayoutBoundsForNode(projection, layout, node.id) ?? bounds;
    const dropArea = createEditorDropArea(
      rect,
      getOwnRecordValue(measuredGroups, group.id),
      edgeRatio,
      false,
      behavior,
    );
    const occlusionRects = dropSurfaceOcclusions(projection, layout, node.id, measuredGroups);
    const acquisitionRect = emptyGroupAcquisitionRect(group, rect, targetSurfaceBounds);
    if (acquisitionRect.inlineSize <= 0 || acquisitionRect.blockSize <= 0) continue;

    // Empty retained groups are destinations, not useful split anchors. Give
    // the entire visible placeholder to the center action so there is no dead
    // strip around the affordance.
    if (group.panelIds.length === 0) {
      const request = createPanelDropRequest(projection, panelId, group.id, node.id, {
        kind: "center",
        ratio: 1,
      });
      if (request === undefined) continue;
      const geometry = {
        id: `center:${node.id}`,
        label: labels.movedPanelTo({
          title: request.panel.title,
          group: groupLabel(group),
        }),
        hitRect: acquisitionRect,
        request,
        acquisitionPriority: 1,
        occlusionRects,
      };
      if (deferredPlans === undefined) {
        const plan = planPanelDrop(
          planDrop,
          request,
          rect,
          layout,
          splitterSize,
          targetSurfaceBounds,
        );
        if (plan === undefined) continue;
        candidates.push({ ...geometry, previewRect: plan.previewRect, plan });
      } else {
        deferredPlans.centers.push(
          deferCenterPanelDropCandidate(
            geometry,
            deferredPlans.planner,
            rect,
            layout,
            splitterSize,
            targetSurfaceBounds,
          ),
        );
      }
      continue;
    }

    for (const target of createDropTargets(node.id, rect, edgeRatio)) {
      if (target.kind === "inside") {
        if (group.id === sourceGroup.id) continue;
        const request = createPanelDropRequest(projection, panelId, group.id, node.id, {
          kind: "center",
          ratio: 1,
        });
        if (request === undefined) continue;
        const geometry = {
          id: `center:${node.id}`,
          label: labels.movedPanelTo({
            title: request.panel.title,
            group: groupLabel(group),
          }),
          hitRect: target.rect,
          request,
          acquisitionPriority: 0,
          dropArea,
          occlusionRects,
        };
        if (deferredPlans === undefined) {
          const plan = planPanelDrop(
            planDrop,
            request,
            rect,
            layout,
            splitterSize,
            targetSurfaceBounds,
          );
          if (plan === undefined) continue;
          candidates.push({ ...geometry, previewRect: plan.previewRect, plan });
        } else {
          deferredPlans.centers.push(
            deferCenterPanelDropCandidate(
              geometry,
              deferredPlans.planner,
              rect,
              layout,
              splitterSize,
              targetSurfaceBounds,
            ),
          );
        }
        continue;
      }

      // Splitting a group's sole panel against itself would create an empty source group.
      // Other target groups remain valid even when the source has a single panel.
      if (group.id === sourceGroup.id && sourceGroup.panelIds.length <= 1) continue;
      const request = createPanelDropRequest(projection, panelId, group.id, node.id, {
        kind: "edge",
        edge: target.edge,
        ratio: clampRatio(splitRatio),
      });
      if (request === undefined) continue;
      const geometry = {
        id: `edge:${node.id}:${target.edge}`,
        hitRect: target.rect,
        request,
        acquisitionPriority: 0,
        dropArea,
        occlusionRects,
      };
      const edge = target.edge;
      const resolve = (planner: typeof planDrop): PanelDropCandidate<TCommand> | undefined => {
        const plan = planPanelDrop(
          planner,
          request,
          rect,
          layout,
          splitterSize,
          targetSurfaceBounds,
        );
        if (plan === undefined) return undefined;
        return {
          ...geometry,
          label: splitLabel(request.panel, group, edge, direction, labels.splitPanel),
          previewRect: plan.previewRect,
          plan,
        };
      };
      if (deferredPlans === undefined) {
        const candidate = resolve(planDrop);
        if (candidate !== undefined) candidates.push(candidate);
      } else {
        const planner = deferredPlans.planner;
        // null records a rejected plan; never retry it during the same gesture.
        let resolved: PanelDropCandidate<TCommand> | null | undefined;
        deferredPlans.edges.push({
          ...geometry,
          resolve: () => {
            if (resolved === undefined) resolved = resolve(planner) ?? null;
            return resolved ?? undefined;
          },
        });
      }
    }
  }

  return candidates;
}

function deferCenterPanelDropCandidate<TCommand>(
  geometry: Omit<PanelDropCandidate<TCommand>, "plan" | "previewRect">,
  planner: NonNullable<Parameters<typeof planPanelDrop<TCommand>>[0]>,
  targetRect: LogicalRect,
  layout: ResolvedLayout,
  splitterSize: number,
  targetSurfaceBounds: LogicalRect,
): DeferredPanelDropCandidate<TCommand> {
  let resolved: PanelDropCandidate<TCommand> | null | undefined;
  return {
    ...geometry,
    resolve: () => {
      if (resolved === undefined) {
        const plan = planPanelDrop(
          planner,
          geometry.request,
          targetRect,
          layout,
          splitterSize,
          targetSurfaceBounds,
        );
        resolved = plan === undefined ? null : { ...geometry, previewRect: plan.previewRect, plan };
      }
      return resolved ?? undefined;
    },
  };
}

export function planPanelDrop<TCommand>(
  planner:
    | ((
        request: WorkspacePanelDropRequest,
        context: WorkspacePanelDropPlanContext,
      ) => WorkspacePanelDropPlan<TCommand> | undefined)
    | undefined,
  request: WorkspacePanelDropRequest,
  targetRect: LogicalRect,
  layout: ResolvedLayout,
  splitterSize: number,
  targetSurfaceBounds?: LogicalRect,
): WorkspacePanelDropPlan<TCommand> | undefined {
  if (planner === undefined) return undefined;
  const bounds = targetSurfaceBounds ?? getOwnRecordValue(layout.nodeRects, layout.rootNodeId);
  if (bounds === undefined) return undefined;
  const context = Object.freeze({
    bounds: Object.freeze({ ...bounds }),
    targetRect: Object.freeze({ ...targetRect }),
    splitterSize: Number.isFinite(splitterSize) && splitterSize >= 0 ? Math.round(splitterSize) : 6,
  });
  try {
    const planned = planner(freezeDropRequest(request), context);
    if (planned === undefined || !validPreviewRect(planned.previewRect, bounds)) return undefined;
    return Object.freeze({
      command: planned.command,
      previewRect: Object.freeze({ ...planned.previewRect }),
    });
  } catch {
    return undefined;
  }
}

function validPreviewRect(rect: LogicalRect, bounds: LogicalRect): boolean {
  return (
    [rect.inlineStart, rect.blockStart, rect.inlineSize, rect.blockSize].every(Number.isFinite) &&
    rect.inlineSize >= 0 &&
    rect.blockSize >= 0 &&
    rect.inlineStart >= bounds.inlineStart &&
    rect.blockStart >= bounds.blockStart &&
    rect.inlineStart + rect.inlineSize <= bounds.inlineStart + bounds.inlineSize &&
    rect.blockStart + rect.blockSize <= bounds.blockStart + bounds.blockSize
  );
}

/**
 * Match the editor-style acquisition region, independently of planned geometry.
 * Legacy candidates without a drop area retain their rectangle-based behavior.
 */
export function hitTestPanelDropCandidates<TCommand>(
  candidates: readonly (PanelDropCandidate<TCommand> | DeferredPanelDropCandidate<TCommand>)[],
  point: LogicalPoint,
  enableSplitting = true,
): PanelDropCandidate<TCommand> | undefined {
  let center: PanelDropCandidate<TCommand> | undefined;
  let edge: PanelDropCandidate<TCommand> | undefined;
  let edgeCandidateDistance = Number.POSITIVE_INFINITY;
  for (const entry of candidates) {
    if (entry.occlusionRects?.some((rect) => containsPoint(rect, point))) continue;
    if (entry.dropArea === undefined) {
      if (!containsPoint(entry.hitRect, point)) continue;
    } else {
      const region = hitTestEditorDropArea(entry.dropArea, point, enableSplitting);
      const target = entry.request.target;
      if (region !== (target.kind === "center" ? "center" : target.edge)) continue;
    }
    const candidate = "resolve" in entry ? entry.resolve() : entry;
    if (candidate === undefined) continue;
    if (candidate.request.target.kind === "center") {
      if (center === undefined || compareCenterCandidate(candidate, center) < 0) {
        center = candidate;
      }
      continue;
    }
    const distance = edgeDistance(candidate, point);
    if (
      edge === undefined ||
      distance < edgeCandidateDistance ||
      (distance === edgeCandidateDistance && compareCodeUnits(candidate.id, edge.id) < 0)
    ) {
      edge = candidate;
      edgeCandidateDistance = distance;
    }
  }
  return center ?? edge;
}

function compareCenterCandidate<TCommand>(
  left: PanelDropCandidate<TCommand>,
  right: PanelDropCandidate<TCommand>,
): number {
  return (
    right.acquisitionPriority - left.acquisitionPriority ||
    left.hitRect.inlineSize * left.hitRect.blockSize -
      right.hitRect.inlineSize * right.hitRect.blockSize ||
    compareCodeUnits(left.id, right.id)
  );
}

export function groupForPanel(
  projection: WorkspaceProjection,
  panelId: string,
): WorkspaceGroupView | undefined {
  return Object.values(projection.groups).find((group) => group.panelIds.includes(panelId));
}

export function nodeForGroup(projection: WorkspaceProjection, groupId: string): string | undefined {
  return Object.values(projection.nodes).find(
    (node) => node.kind === "group" && node.groupId === groupId,
  )?.id;
}

/** Occlude lower surfaces even when the foreground has no allowed drop plan. */
export function dropSurfaceOcclusions(
  projection: WorkspaceProjection,
  layout: ResolvedLayout,
  nodeId: string,
  measuredGroups: Readonly<Record<string, MeasuredDropGroup>> = {},
): readonly LogicalRect[] {
  const surfaces = projection.floatingSurfaces ?? [];
  const ownIndex = surfaces.findIndex((surface) =>
    subtreeContainsNode(projection, surface.rootNodeId, nodeId),
  );
  return surfaces.slice(ownIndex + 1).flatMap((surface) => {
    const rect = getOwnRecordValue(layout.nodeRects, surface.rootNodeId);
    const headers = Object.entries(measuredGroups).flatMap(([groupId, measured]) => {
      const groupNodeId = nodeForGroup(projection, groupId);
      return groupNodeId !== undefined &&
        subtreeContainsNode(projection, surface.rootNodeId, groupNodeId)
        ? measured.headerRects
        : [];
    });
    return rect === undefined ? headers : [rect, ...headers];
  });
}

/** Resolve the root geometry of the same-document surface containing a node. */
export function surfaceLayoutBoundsForNode(
  projection: WorkspaceProjection,
  layout: ResolvedLayout,
  nodeId: string,
): LogicalRect | undefined {
  for (const surface of projection.floatingSurfaces ?? []) {
    if (subtreeContainsNode(projection, surface.rootNodeId, nodeId)) {
      return getOwnRecordValue(layout.nodeRects, surface.rootNodeId);
    }
  }
  return getOwnRecordValue(layout.nodeRects, layout.rootNodeId);
}

export function panelsForGroup(
  projection: WorkspaceProjection,
  group: WorkspaceGroupView,
): readonly WorkspacePanelView[] {
  return group.panelIds
    .map((panelId) => getOwnRecordValue(projection.panels, panelId))
    .filter((panel): panel is WorkspacePanelView => panel !== undefined);
}

export function logicalEdgeLabel(
  edge: WorkspaceLogicalEdge,
  direction: WorkspaceDirection,
): WorkspacePhysicalEdge {
  if (edge === "block-start") return "above";
  if (edge === "block-end") return "below";
  if (edge === "inline-start") return direction === "rtl" ? "right" : "left";
  return direction === "rtl" ? "left" : "right";
}

export function splitLabel(
  panel: WorkspacePanelView,
  group: WorkspaceGroupView,
  edge: WorkspaceLogicalEdge,
  direction: WorkspaceDirection,
  format: PanelDropLabels["splitPanel"] = DEFAULT_PANEL_DROP_LABELS.splitPanel,
): string {
  return format({
    title: panel.title,
    edge: logicalEdgeLabel(edge, direction),
    group: groupLabel(group),
  });
}

export function groupLabel(group: WorkspaceGroupView): string {
  return group.label?.trim() || "panel group";
}

function clampRatio(value: number): number {
  return Number.isFinite(value) ? Math.min(0.9, Math.max(0.1, value)) : 0.5;
}

function edgeDistance(candidate: PanelDropCandidate, point: LogicalPoint): number {
  const target = candidate.request.target;
  if (target.kind !== "edge") return Number.POSITIVE_INFINITY;
  const rect = candidate.hitRect;
  if (target.edge === "inline-start") return Math.abs(point.inline - rect.inlineStart);
  if (target.edge === "inline-end") {
    return Math.abs(rect.inlineStart + rect.inlineSize - point.inline);
  }
  if (target.edge === "block-start") return Math.abs(point.block - rect.blockStart);
  return Math.abs(rect.blockStart + rect.blockSize - point.block);
}

function freezeDropRequest(request: WorkspacePanelDropRequest): WorkspacePanelDropRequest {
  const copyPanel = (panel: WorkspacePanelView) => Object.freeze({ ...panel });
  const copyGroup = (group: WorkspaceGroupView) =>
    Object.freeze({ ...group, panelIds: Object.freeze([...group.panelIds]) });
  return Object.freeze({
    ...request,
    panel: copyPanel(request.panel),
    sourceGroup: copyGroup(request.sourceGroup),
    sourcePanels: Object.freeze(request.sourcePanels.map(copyPanel)),
    targetGroup: copyGroup(request.targetGroup),
    targetPanels: Object.freeze(request.targetPanels.map(copyPanel)),
    target: Object.freeze({ ...request.target }),
  });
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function subtreeContainsNode(
  projection: WorkspaceProjection,
  rootNodeId: string,
  targetNodeId: string,
  visited = new Set<string>(),
): boolean {
  if (rootNodeId === targetNodeId) return true;
  if (visited.has(rootNodeId)) return false;
  visited.add(rootNodeId);
  const root = getOwnRecordValue(projection.nodes, rootNodeId);
  return (
    root?.kind === "split" &&
    root.childIds.some((childId) => subtreeContainsNode(projection, childId, targetNodeId, visited))
  );
}

function expandedAxis(
  start: number,
  size: number,
  boundsStart: number,
  boundsSize: number,
  minimumSize: number,
): { readonly start: number; readonly size: number } {
  const safeBoundsSize = Math.max(0, boundsSize);
  const safeMinimum = Number.isFinite(minimumSize) ? Math.max(0, Math.round(minimumSize)) : 96;
  const targetSize = Math.min(safeBoundsSize, Math.max(Math.max(0, size), safeMinimum));
  const centeredStart = Math.round(start + size / 2 - targetSize / 2);
  const maximumStart = boundsStart + safeBoundsSize - targetSize;
  return {
    start: Math.min(maximumStart, Math.max(boundsStart, centeredStart)),
    size: targetSize,
  };
}

function expandAxis(
  start: number,
  size: number,
  boundsStart: number,
  boundsSize: number,
  minimumSize: number,
): Pick<LogicalRect, "inlineStart" | "inlineSize"> {
  const expanded = expandedAxis(start, size, boundsStart, boundsSize, minimumSize);
  return { inlineStart: expanded.start, inlineSize: expanded.size };
}

function expandBlockAxis(
  start: number,
  size: number,
  boundsStart: number,
  boundsSize: number,
  minimumSize: number,
): Pick<LogicalRect, "blockStart" | "blockSize"> {
  const expanded = expandedAxis(start, size, boundsStart, boundsSize, minimumSize);
  return { blockStart: expanded.start, blockSize: expanded.size };
}

const DEFAULT_PANEL_DROP_LABELS: PanelDropLabels = Object.freeze({
  movedPanelTo: ({ title, group }: { readonly title: string; readonly group: string }) =>
    `Move ${title} to ${group}`,
  splitPanel: ({
    title,
    edge,
    group,
  }: {
    readonly title: string;
    readonly edge: WorkspacePhysicalEdge;
    readonly group: string;
  }) => `Split ${title} ${edge} of ${group}`,
});
