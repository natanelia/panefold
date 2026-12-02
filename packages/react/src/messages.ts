import type { WorkspaceDispatchStatus } from "./types";

export type WorkspacePhysicalEdge = "left" | "right" | "above" | "below";
export type WorkspaceFloatingResizeEdge =
  | "top"
  | "right"
  | "bottom"
  | "left"
  | "top-left"
  | "top-right"
  | "bottom-right"
  | "bottom-left";

/** Every user-visible string emitted by the reference React projection. */
export interface WorkspaceMessageCatalog {
  workspaceLabel(): string;
  panelGroupFallback(): string;
  groupFallback(): string;
  panelFallback(): string;
  panelRenderFailed(values: { readonly title: string }): string;
  panelRenderRecovery(): string;
  retry(): string;
  resizedWorkspacePanes(): string;
  selectedPanel(values: { readonly title: string }): string;
  activatedPanel(values: { readonly title: string }): string;
  closedPanel(values: { readonly title: string }): string;
  movedPanel(values: { readonly title: string }): string;
  movedPanelTo(values: { readonly title: string; readonly group: string }): string;
  floatedPanel(values: { readonly title: string }): string;
  floatPanel(values: { readonly title: string }): string;
  moveCancelled(): string;
  workspaceRegions(): string;
  currentWorkspaceRegion(): string;
  regionOption(values: { readonly label: string; readonly panelCount: number }): string;
  resizeAdjacentPanes(): string;
  primaryPanePercent(values: { readonly percent: number }): string;
  closePanel(values: { readonly title: string }): string;
  actionsForPanel(values: { readonly title: string }): string;
  panelActions(values: { readonly title: string }): string;
  chooseDestination(): string;
  cancelMove?(): string;
  moveHere?(): string;
  moveToGroup(values: { readonly group: string }): string;
  /** Optional group-container strings; omitted methods use the English fallback. */
  removePanelContainer?(values: { readonly target: string }): string;
  removedPanelContainer?(values: { readonly group: string; readonly target: string }): string;
  movePanelContainer?(values: { readonly group: string }): string;
  mergePanelContainers?(values: { readonly source: string; readonly target: string }): string;
  swapPanelContainers?(values: { readonly source: string; readonly target: string }): string;
  movePanelContainerBeside?(values: {
    readonly source: string;
    readonly edge: WorkspacePhysicalEdge;
    readonly target: string;
  }): string;
  groupMoveCancelledNoDestination?(): string;
  groupMoveRejected?(): string;
  workspaceChangedBeforeGroupMove?(): string;
  directGroupPlacementUnsupported?(): string;
  groupPlacementUnavailable?(): string;
  movePanelDialog(values: { readonly title: string }): string;
  noAvailableGroup(): string;
  moveInstructions(): string;
  missingRenderer(values: { readonly type: string }): string;
  noWorkspaceLayout(): string;
  emptyWorkspaceInstructions(): string;
  emptyPanelGroupInstructions(values: { readonly group: string }): string;
  commandQueued(values: { readonly label: string }): string;
  commandRejected(values: { readonly label: string; readonly reason?: string }): string;
  resizeDidNotCommit(values: { readonly status: WorkspaceDispatchStatus }): string;
  /** Optional direct-manipulation strings; omitted methods use the English fallback. */
  splitPanel?(values: {
    readonly title: string;
    readonly edge: WorkspacePhysicalEdge;
    readonly group: string;
  }): string;
  splitEdge?(values: { readonly edge: WorkspacePhysicalEdge }): string;
  openPanelInNewWindow?(values: { readonly title: string }): string;
  openInNewWindow?(): string;
  openedPanelInNewWindow?(values: { readonly title: string }): string;
  couldNotOpenPanelInNewWindow?(values: { readonly title: string }): string;
  newWindowUnavailable?(): string;
  panelNotReadyForNewWindow?(): string;
  panelMoveCancelledNoDestination?(): string;
  panelMoveRejected?(): string;
  workspaceChangedBeforePanelMove?(): string;
  directPanelPlacementUnsupported?(): string;
  panelPlacementUnavailable?(): string;
  moveTabBefore?(values: { readonly title: string; readonly anchor: string }): string;
  moveTabAfter?(values: { readonly title: string; readonly anchor: string }): string;
  movedTabBefore?(values: { readonly title: string; readonly anchor: string }): string;
  movedTabAfter?(values: { readonly title: string; readonly anchor: string }): string;
  keptTabPosition?(values: { readonly title: string }): string;
  floatingSurface?(values: { readonly title: string }): string;
  moveFloatingSurface?(values: { readonly title: string }): string;
  movedFloatingSurface?(values: { readonly title: string }): string;
  resizeFloatingSurface?(values: {
    readonly title: string;
    readonly edge: WorkspaceFloatingResizeEdge;
  }): string;
  resizedFloatingSurface?(values: { readonly title: string }): string;
  minimizeFloatingSurface?(values: { readonly title: string }): string;
  minimizedFloatingSurface?(values: { readonly title: string }): string;
  maximizeFloatingSurface?(values: { readonly title: string }): string;
  maximizedFloatingSurface?(values: { readonly title: string }): string;
  restoreFloatingSurface?(values: { readonly title: string }): string;
  restoredFloatingSurface?(values: { readonly title: string }): string;
  redockFloatingSurface?(values: { readonly title: string }): string;
  redockedFloatingSurface?(values: { readonly title: string }): string;
  raisedFloatingSurface?(values: { readonly title: string }): string;
}

export const ENGLISH_WORKSPACE_MESSAGES = Object.freeze({
  workspaceLabel: () => "Workspace",
  panelGroupFallback: () => "Panel group",
  groupFallback: () => "group",
  panelFallback: () => "panel",
  panelRenderFailed: ({ title }) => `${title} could not be rendered`,
  panelRenderRecovery: () => "The workspace is still safe. Retry or close this panel.",
  retry: () => "Retry",
  resizedWorkspacePanes: () => "Resized workspace panes",
  selectedPanel: ({ title }) => `Selected ${title}`,
  activatedPanel: ({ title }) => `Activated ${title}`,
  closedPanel: ({ title }) => `Closed ${title}`,
  movedPanel: ({ title }) => `Moved ${title}`,
  movedPanelTo: ({ title, group }) => `Moved ${title} to ${group}`,
  floatedPanel: ({ title }) => `Floated ${title}`,
  floatPanel: ({ title }) => `Float ${title}`,
  moveCancelled: () => "Move cancelled",
  workspaceRegions: () => "Workspace regions",
  currentWorkspaceRegion: () => "Current workspace region",
  regionOption: ({ label, panelCount }) => `${label} · ${String(panelCount)}`,
  resizeAdjacentPanes: () => "Resize adjacent workspace panes",
  primaryPanePercent: ({ percent }) =>
    `Primary pane ${new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(percent)} percent`,
  closePanel: ({ title }) => `Close ${title}`,
  actionsForPanel: ({ title }) => `Actions for ${title}`,
  panelActions: ({ title }) => `${title} actions`,
  chooseDestination: () => "Choose destination…",
  cancelMove: () => "Cancel move",
  moveHere: () => "Move here",
  moveToGroup: ({ group }) => `Move to ${group}`,
  removePanelContainer: ({ target }) => `Remove panel container (merge into ${target})`,
  removedPanelContainer: ({ group, target }) =>
    `Removed ${group} panel container and moved its tabs to ${target}`,
  movePanelContainer: ({ group }) => `Move ${group} panel container`,
  mergePanelContainers: ({ source, target }) => `Merge ${source} into ${target}`,
  swapPanelContainers: ({ source, target }) => `Swap ${source} and ${target} panel containers`,
  movePanelContainerBeside: ({ source, edge, target }) =>
    `Move ${source} ${physicalEdgeRelation(edge, target)}`,
  groupMoveCancelledNoDestination: () =>
    "Panel container move cancelled. No destination was selected.",
  groupMoveRejected: () => "Panel container move was rejected.",
  workspaceChangedBeforeGroupMove: () =>
    "The workspace changed before the panel container could be moved.",
  directGroupPlacementUnsupported: () =>
    "This workspace does not support direct panel container placement.",
  groupPlacementUnavailable: () => "The panel container placement is no longer available.",
  movePanelDialog: ({ title }) => `Move ${title}`,
  noAvailableGroup: () => "No available group",
  moveInstructions: () => "Use arrow keys to preview, Enter to move, or Escape to cancel.",
  missingRenderer: ({ type }) =>
    `Renderer ${type} is unavailable. The panel descriptor and placement remain recoverable.`,
  noWorkspaceLayout: () => "No workspace layout",
  emptyWorkspaceInstructions: () => "Open a panel or restore a workspace preset to begin.",
  emptyPanelGroupInstructions: ({ group }) =>
    `${group} is empty. Drag a panel here or choose this group as a move destination.`,
  commandQueued: ({ label }) => `${label} queued`,
  commandRejected: ({ label, reason }) =>
    reason === undefined ? `${label} was rejected` : `${label} was rejected. ${reason}`,
  resizeDidNotCommit: ({ status }) => `Resize did not commit (${status}).`,
  splitPanel: ({ title, edge, group }) => `Split ${title} ${edge} of ${group}`,
  splitEdge: ({ edge }) => `Split ${edge}`,
  openPanelInNewWindow: ({ title }) => `Open ${title} in a new window`,
  openInNewWindow: () => "Open in new window",
  openedPanelInNewWindow: ({ title }) => `Opened ${title} in a new window`,
  couldNotOpenPanelInNewWindow: ({ title }) => `Could not open ${title} in a new window`,
  newWindowUnavailable: () => "New window is unavailable for this workspace.",
  panelNotReadyForNewWindow: () => "The panel is not ready to move to a new window.",
  panelMoveCancelledNoDestination: () => "Panel move cancelled. No destination was selected.",
  panelMoveRejected: () => "Panel move was rejected.",
  workspaceChangedBeforePanelMove: () => "The workspace changed before the panel could be moved.",
  directPanelPlacementUnsupported: () => "This workspace does not support direct panel placement.",
  panelPlacementUnavailable: () => "The panel placement is no longer available.",
  moveTabBefore: ({ title, anchor }) => `Move ${title} tab before ${anchor}`,
  moveTabAfter: ({ title, anchor }) => `Move ${title} tab after ${anchor}`,
  movedTabBefore: ({ title, anchor }) => `Moved ${title} tab before ${anchor}`,
  movedTabAfter: ({ title, anchor }) => `Moved ${title} tab after ${anchor}`,
  keptTabPosition: ({ title }) => `${title} tab kept in place`,
  floatingSurface: ({ title }) => `${title} floating window`,
  moveFloatingSurface: ({ title }) => `Move ${title} floating window`,
  movedFloatingSurface: ({ title }) => `Moved ${title} floating window`,
  resizeFloatingSurface: ({ title, edge }) =>
    `Resize ${title} floating window from ${floatingResizeEdgeLabel(edge)}`,
  resizedFloatingSurface: ({ title }) => `Resized ${title} floating window`,
  minimizeFloatingSurface: ({ title }) => `Minimize ${title} floating window`,
  minimizedFloatingSurface: ({ title }) => `Minimized ${title} floating window`,
  maximizeFloatingSurface: ({ title }) => `Maximize ${title} floating window`,
  maximizedFloatingSurface: ({ title }) => `Maximized ${title} floating window`,
  restoreFloatingSurface: ({ title }) => `Restore ${title} floating window`,
  restoredFloatingSurface: ({ title }) => `Restored ${title} floating window`,
  redockFloatingSurface: ({ title }) => `Dock ${title} in the workspace`,
  redockedFloatingSurface: ({ title }) => `Docked ${title} in the workspace`,
  raisedFloatingSurface: ({ title }) => `Raised ${title} floating window`,
} satisfies WorkspaceMessageCatalog);

export interface ResolvedWorkspaceInteractionMessages {
  readonly panelGroupFallback: () => string;
  readonly movedPanelTo: (values: { readonly title: string; readonly group: string }) => string;
  readonly moveCancelled: () => string;
  readonly movePanelContainer: (values: { readonly group: string }) => string;
  readonly mergePanelContainers: (values: {
    readonly source: string;
    readonly target: string;
  }) => string;
  readonly swapPanelContainers: (values: {
    readonly source: string;
    readonly target: string;
  }) => string;
  readonly movePanelContainerBeside: (values: {
    readonly source: string;
    readonly edge: WorkspacePhysicalEdge;
    readonly target: string;
  }) => string;
  readonly groupMoveCancelledNoDestination: () => string;
  readonly groupMoveRejected: () => string;
  readonly workspaceChangedBeforeGroupMove: () => string;
  readonly directGroupPlacementUnsupported: () => string;
  readonly groupPlacementUnavailable: () => string;
  readonly splitPanel: (values: {
    readonly title: string;
    readonly edge: WorkspacePhysicalEdge;
    readonly group: string;
  }) => string;
  readonly splitEdge: (values: { readonly edge: WorkspacePhysicalEdge }) => string;
  readonly openPanelInNewWindow: (values: { readonly title: string }) => string;
  readonly openInNewWindow: () => string;
  readonly openedPanelInNewWindow: (values: { readonly title: string }) => string;
  readonly couldNotOpenPanelInNewWindow: (values: { readonly title: string }) => string;
  readonly newWindowUnavailable: () => string;
  readonly panelNotReadyForNewWindow: () => string;
  readonly panelMoveCancelledNoDestination: () => string;
  readonly panelMoveRejected: () => string;
  readonly workspaceChangedBeforePanelMove: () => string;
  readonly directPanelPlacementUnsupported: () => string;
  readonly panelPlacementUnavailable: () => string;
  readonly moveTabBefore: (values: { readonly title: string; readonly anchor: string }) => string;
  readonly moveTabAfter: (values: { readonly title: string; readonly anchor: string }) => string;
  readonly movedTabBefore: (values: { readonly title: string; readonly anchor: string }) => string;
  readonly movedTabAfter: (values: { readonly title: string; readonly anchor: string }) => string;
  readonly keptTabPosition: (values: { readonly title: string }) => string;
  readonly floatingSurface: (values: { readonly title: string }) => string;
  readonly moveFloatingSurface: (values: { readonly title: string }) => string;
  readonly movedFloatingSurface: (values: { readonly title: string }) => string;
  readonly resizeFloatingSurface: (values: {
    readonly title: string;
    readonly edge: WorkspaceFloatingResizeEdge;
  }) => string;
  readonly resizedFloatingSurface: (values: { readonly title: string }) => string;
  readonly minimizeFloatingSurface: (values: { readonly title: string }) => string;
  readonly minimizedFloatingSurface: (values: { readonly title: string }) => string;
  readonly maximizeFloatingSurface: (values: { readonly title: string }) => string;
  readonly maximizedFloatingSurface: (values: { readonly title: string }) => string;
  readonly restoreFloatingSurface: (values: { readonly title: string }) => string;
  readonly restoredFloatingSurface: (values: { readonly title: string }) => string;
  readonly redockFloatingSurface: (values: { readonly title: string }) => string;
  readonly redockedFloatingSurface: (values: { readonly title: string }) => string;
  readonly raisedFloatingSurface: (values: { readonly title: string }) => string;
}

export function resolveWorkspaceInteractionMessages(
  catalog: WorkspaceMessageCatalog,
): ResolvedWorkspaceInteractionMessages {
  return {
    panelGroupFallback: catalog.panelGroupFallback.bind(catalog),
    movedPanelTo: catalog.movedPanelTo.bind(catalog),
    moveCancelled: catalog.moveCancelled.bind(catalog),
    movePanelContainer:
      catalog.movePanelContainer?.bind(catalog) ?? ENGLISH_WORKSPACE_MESSAGES.movePanelContainer,
    mergePanelContainers:
      catalog.mergePanelContainers?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.mergePanelContainers,
    swapPanelContainers:
      catalog.swapPanelContainers?.bind(catalog) ?? ENGLISH_WORKSPACE_MESSAGES.swapPanelContainers,
    movePanelContainerBeside:
      catalog.movePanelContainerBeside?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.movePanelContainerBeside,
    groupMoveCancelledNoDestination:
      catalog.groupMoveCancelledNoDestination?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.groupMoveCancelledNoDestination,
    groupMoveRejected:
      catalog.groupMoveRejected?.bind(catalog) ?? ENGLISH_WORKSPACE_MESSAGES.groupMoveRejected,
    workspaceChangedBeforeGroupMove:
      catalog.workspaceChangedBeforeGroupMove?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.workspaceChangedBeforeGroupMove,
    directGroupPlacementUnsupported:
      catalog.directGroupPlacementUnsupported?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.directGroupPlacementUnsupported,
    groupPlacementUnavailable:
      catalog.groupPlacementUnavailable?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.groupPlacementUnavailable,
    splitPanel:
      catalog === ENGLISH_WORKSPACE_MESSAGES
        ? ENGLISH_WORKSPACE_MESSAGES.splitPanel
        : (catalog.splitPanel?.bind(catalog) ?? ENGLISH_WORKSPACE_MESSAGES.splitPanel),
    splitEdge: catalog.splitEdge?.bind(catalog) ?? (({ edge }) => `Split ${edge}`),
    openPanelInNewWindow:
      catalog.openPanelInNewWindow?.bind(catalog) ??
      (({ title }) => `Open ${title} in a new window`),
    openInNewWindow: catalog.openInNewWindow?.bind(catalog) ?? (() => "Open in new window"),
    openedPanelInNewWindow:
      catalog.openedPanelInNewWindow?.bind(catalog) ??
      (({ title }) => `Opened ${title} in a new window`),
    couldNotOpenPanelInNewWindow:
      catalog.couldNotOpenPanelInNewWindow?.bind(catalog) ??
      (({ title }) => `Could not open ${title} in a new window`),
    newWindowUnavailable:
      catalog.newWindowUnavailable?.bind(catalog) ??
      (() => "New window is unavailable for this workspace."),
    panelNotReadyForNewWindow:
      catalog.panelNotReadyForNewWindow?.bind(catalog) ??
      (() => "The panel is not ready to move to a new window."),
    panelMoveCancelledNoDestination:
      catalog.panelMoveCancelledNoDestination?.bind(catalog) ??
      (() => "Panel move cancelled. No destination was selected."),
    panelMoveRejected:
      catalog.panelMoveRejected?.bind(catalog) ?? (() => "Panel move was rejected."),
    workspaceChangedBeforePanelMove:
      catalog.workspaceChangedBeforePanelMove?.bind(catalog) ??
      (() => "The workspace changed before the panel could be moved."),
    directPanelPlacementUnsupported:
      catalog.directPanelPlacementUnsupported?.bind(catalog) ??
      (() => "This workspace does not support direct panel placement."),
    panelPlacementUnavailable:
      catalog.panelPlacementUnavailable?.bind(catalog) ??
      (() => "The panel placement is no longer available."),
    moveTabBefore:
      catalog.moveTabBefore?.bind(catalog) ??
      (({ title, anchor }) => `Move ${title} tab before ${anchor}`),
    moveTabAfter:
      catalog.moveTabAfter?.bind(catalog) ??
      (({ title, anchor }) => `Move ${title} tab after ${anchor}`),
    movedTabBefore:
      catalog.movedTabBefore?.bind(catalog) ??
      (({ title, anchor }) => `Moved ${title} tab before ${anchor}`),
    movedTabAfter:
      catalog.movedTabAfter?.bind(catalog) ??
      (({ title, anchor }) => `Moved ${title} tab after ${anchor}`),
    keptTabPosition:
      catalog.keptTabPosition?.bind(catalog) ?? (({ title }) => `${title} tab kept in place`),
    floatingSurface:
      catalog.floatingSurface?.bind(catalog) ?? ENGLISH_WORKSPACE_MESSAGES.floatingSurface,
    moveFloatingSurface:
      catalog.moveFloatingSurface?.bind(catalog) ?? ENGLISH_WORKSPACE_MESSAGES.moveFloatingSurface,
    movedFloatingSurface:
      catalog.movedFloatingSurface?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.movedFloatingSurface,
    resizeFloatingSurface:
      catalog.resizeFloatingSurface?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.resizeFloatingSurface,
    resizedFloatingSurface:
      catalog.resizedFloatingSurface?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.resizedFloatingSurface,
    minimizeFloatingSurface:
      catalog.minimizeFloatingSurface?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.minimizeFloatingSurface,
    minimizedFloatingSurface:
      catalog.minimizedFloatingSurface?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.minimizedFloatingSurface,
    maximizeFloatingSurface:
      catalog.maximizeFloatingSurface?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.maximizeFloatingSurface,
    maximizedFloatingSurface:
      catalog.maximizedFloatingSurface?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.maximizedFloatingSurface,
    restoreFloatingSurface:
      catalog.restoreFloatingSurface?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.restoreFloatingSurface,
    restoredFloatingSurface:
      catalog.restoredFloatingSurface?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.restoredFloatingSurface,
    redockFloatingSurface:
      catalog.redockFloatingSurface?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.redockFloatingSurface,
    redockedFloatingSurface:
      catalog.redockedFloatingSurface?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.redockedFloatingSurface,
    raisedFloatingSurface:
      catalog.raisedFloatingSurface?.bind(catalog) ??
      ENGLISH_WORKSPACE_MESSAGES.raisedFloatingSurface,
  };
}

function physicalEdgeRelation(edge: WorkspacePhysicalEdge, target: string): string {
  return edge === "left" || edge === "right" ? `${edge} of ${target}` : `${edge} ${target}`;
}

function floatingResizeEdgeLabel(edge: WorkspaceFloatingResizeEdge): string {
  return edge.replace("-", " ");
}
