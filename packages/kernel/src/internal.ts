import {
  type AppliedRemoteTransaction,
  type ClosedPanelRecord,
  cloneAndFreeze,
  type EntityTable,
  type GroupId,
  type GroupRecord,
  type LayoutNode,
  type NodeId,
  type PanelId,
  type PanelRecord,
  type SurfaceId,
  type SurfaceRecord,
  type WorkspaceSnapshot,
} from "@panefold/model";

export { NORMALIZED_SPLIT_WEIGHT_TOTAL as NORMALIZED_WEIGHT_TOTAL } from "@panefold/model";

/** Stable UTF-16 code-unit ordering; independent of host locale and ICU data. */
export function compareCanonicalStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

// Only snapshots constructed here are known to have owned, frozen entity tables.
// A shallowly frozen caller snapshot is not sufficient proof of ownership.
const ownedSnapshots = new WeakSet<WorkspaceSnapshot>();

function createCanonicalEntityTable<Id extends string, Entity extends { readonly id: Id }>(
  entities: ReadonlyMap<Id, Entity>,
  previous?: EntityTable<Id, Entity>,
): EntityTable<Id, Entity> {
  if (previous !== undefined && entities.size === previous.ids.length) {
    let index = 0;
    for (const [id, entity] of entities) {
      if (previous.ids[index] !== id || previous.byId[String(id)] !== entity) break;
      index += 1;
    }
    if (index === entities.size) return previous;
  }

  const sorted = [...entities.values()].sort((left, right) =>
    compareCanonicalStrings(String(left.id), String(right.id)),
  );
  const byId: Record<string, Entity> = Object.create(null) as Record<string, Entity>;
  for (const entity of sorted) byId[String(entity.id)] = cloneAndFreeze(entity);
  return Object.freeze({
    ids: Object.freeze(sorted.map((entity) => entity.id)),
    byId: Object.freeze(byId),
  });
}

export interface MutableWorkspace {
  schemaVersion: number;
  applicationLayoutVersion: number;
  revision: WorkspaceSnapshot["revision"];
  panels: Map<PanelId, PanelRecord>;
  groups: Map<GroupId, GroupRecord>;
  nodes: Map<NodeId, LayoutNode>;
  surfaces: Map<SurfaceId, SurfaceRecord>;
  activation: WorkspaceSnapshot["activation"];
  focusMemory: WorkspaceSnapshot["focusMemory"];
  floatingOrder: SurfaceId[];
  recoverableClosedPanels: ClosedPanelRecord[];
  appliedRemoteTransactions: AppliedRemoteTransaction[];
  metadata: WorkspaceSnapshot["metadata"];
}

function tableToMap<Id extends string, Entity extends { readonly id: Id }>(
  ids: readonly Id[],
  byId: Readonly<Record<string, Entity>>,
): Map<Id, Entity> {
  return new Map(ids.map((id) => [id, byId[String(id)] as Entity]));
}

export function toMutable(snapshot: WorkspaceSnapshot): MutableWorkspace {
  return {
    schemaVersion: snapshot.schemaVersion,
    applicationLayoutVersion: snapshot.applicationLayoutVersion,
    revision: snapshot.revision,
    panels: tableToMap(snapshot.panels.ids, snapshot.panels.byId),
    groups: tableToMap(snapshot.groups.ids, snapshot.groups.byId),
    nodes: tableToMap(snapshot.nodes.ids, snapshot.nodes.byId),
    surfaces: tableToMap(snapshot.surfaces.ids, snapshot.surfaces.byId),
    activation: snapshot.activation,
    focusMemory: snapshot.focusMemory,
    floatingOrder: [...snapshot.floatingOrder],
    recoverableClosedPanels: [...snapshot.recoverableClosedPanels],
    appliedRemoteTransactions: [...snapshot.appliedRemoteTransactions],
    metadata: snapshot.metadata,
  };
}

export function fromMutable(
  state: MutableWorkspace,
  previous?: WorkspaceSnapshot,
): WorkspaceSnapshot {
  const owned = previous !== undefined && ownedSnapshots.has(previous) ? previous : undefined;
  const snapshot = Object.freeze({
    schemaVersion: state.schemaVersion,
    applicationLayoutVersion: state.applicationLayoutVersion,
    revision: state.revision,
    panels: createCanonicalEntityTable(state.panels, owned?.panels),
    groups: createCanonicalEntityTable(state.groups, owned?.groups),
    nodes: createCanonicalEntityTable(state.nodes, owned?.nodes),
    surfaces: createCanonicalEntityTable(state.surfaces, owned?.surfaces),
    activation: cloneAndFreeze(state.activation),
    focusMemory: cloneAndFreeze(state.focusMemory),
    floatingOrder: Object.freeze([...state.floatingOrder]),
    recoverableClosedPanels: Object.freeze(
      state.recoverableClosedPanels.map((record) => cloneAndFreeze(record)),
    ),
    appliedRemoteTransactions: Object.freeze(
      state.appliedRemoteTransactions.map((transaction) => cloneAndFreeze(transaction)),
    ),
    metadata: cloneAndFreeze(state.metadata),
  });
  ownedSnapshots.add(snapshot);
  return snapshot;
}

export function findGroupForPanel(
  state: MutableWorkspace,
  panelId: PanelId,
): GroupRecord | undefined {
  for (const group of state.groups.values()) {
    if (group.panelIds.includes(panelId)) {
      return group;
    }
  }
  return undefined;
}

export function findNodeForGroup(
  state: MutableWorkspace,
  groupId: GroupId,
): LayoutNode | undefined {
  for (const node of state.nodes.values()) {
    if (node.kind === "group" && node.groupId === groupId) {
      return node;
    }
  }
  return undefined;
}

export interface NodeParent {
  readonly kind: "split";
  readonly node: Extract<LayoutNode, { readonly kind: "split" }>;
  readonly childIndex: number;
}

export function findNodeParent(state: MutableWorkspace, nodeId: NodeId): NodeParent | undefined {
  for (const node of state.nodes.values()) {
    if (node.kind !== "split") continue;
    const childIndex = node.children.indexOf(nodeId);
    if (childIndex >= 0) {
      return { kind: "split", node, childIndex };
    }
  }
  return undefined;
}

export function findSurfaceForNode(
  state: MutableWorkspace,
  nodeId: NodeId,
): SurfaceRecord | undefined {
  for (const surface of state.surfaces.values()) {
    const stack: NodeId[] = [surface.rootNodeId];
    const seen = new Set<NodeId>();
    while (stack.length > 0) {
      const current = stack.pop();
      if (current === undefined || seen.has(current)) continue;
      if (current === nodeId) return surface;
      seen.add(current);
      const node = state.nodes.get(current);
      if (node?.kind === "split") stack.push(...node.children);
    }
  }
  return undefined;
}

export function replaceNodeReference(
  state: MutableWorkspace,
  previousId: NodeId,
  nextId: NodeId,
): void {
  const parent = findNodeParent(state, previousId);
  if (parent !== undefined) {
    const children = [...parent.node.children];
    children[parent.childIndex] = nextId;
    state.nodes.set(parent.node.id, { ...parent.node, children });
    return;
  }

  const surface = [...state.surfaces.values()].find(
    (candidate) => candidate.rootNodeId === previousId,
  );
  if (surface !== undefined) {
    state.surfaces.set(surface.id, { ...surface, rootNodeId: nextId });
  }
}

export function detachNodeReference(state: MutableWorkspace, nodeId: NodeId): boolean {
  const parent = findNodeParent(state, nodeId);
  if (parent !== undefined) {
    const children = parent.node.children.filter((child) => child !== nodeId);
    const weights = parent.node.weights.filter((_weight, index) => index !== parent.childIndex);
    state.nodes.set(parent.node.id, {
      ...parent.node,
      children,
      weights,
      collapsedChildIds: parent.node.collapsedChildIds.filter((child) => child !== nodeId),
    });
    return true;
  }

  return false;
}

export function insertByAnchor(
  current: readonly PanelId[],
  inserted: readonly PanelId[],
  beforePanelId?: PanelId,
  afterPanelId?: PanelId,
): readonly PanelId[] | undefined {
  if (beforePanelId !== undefined && afterPanelId !== undefined) {
    return undefined;
  }

  const withoutInserted = current.filter((id) => !inserted.includes(id));
  let index = withoutInserted.length;
  if (beforePanelId !== undefined) {
    index = withoutInserted.indexOf(beforePanelId);
    if (index < 0) return undefined;
  } else if (afterPanelId !== undefined) {
    const anchorIndex = withoutInserted.indexOf(afterPanelId);
    if (anchorIndex < 0) return undefined;
    index = anchorIndex + 1;
  }

  return [...withoutInserted.slice(0, index), ...inserted, ...withoutInserted.slice(index)];
}

export function isFiniteRect(rect: {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}): boolean {
  return (
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width >= 0 &&
    rect.height >= 0
  );
}

export function unique<T>(values: readonly T[]): boolean {
  return new Set(values).size === values.length;
}
