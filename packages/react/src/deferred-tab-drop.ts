import type { WorkspaceCommandAdapter } from "./types";

type TabDropPlanner<TCommand> = NonNullable<WorkspaceCommandAdapter<TCommand>["planPanelTabDrop"]>;

interface DeferredTabDropRegistration {
  readonly capture: () => unknown;
  readonly prepareOnDragStart: boolean;
}

// Only internally owned, snapshot-pure planners may opt in. Weak keys avoid
// retaining retired command adapters or exposing a new public adapter contract.
const captures = new WeakMap<object, DeferredTabDropRegistration>();

export function registerDeferredTabDropPlanner<TCommand>(
  planner: TabDropPlanner<TCommand>,
  capture: () => TabDropPlanner<TCommand>,
  prepareOnDragStart = false,
): void {
  captures.set(planner, { capture, prepareOnDragStart });
}

export function shouldPrepareDeferredDropPlansOnDragStart<TCommand>(
  planner: TabDropPlanner<TCommand>,
): boolean {
  return captures.get(planner)?.prepareOnDragStart ?? false;
}

export function captureDeferredTabDropPlanner<TCommand>(
  planner: TabDropPlanner<TCommand>,
): TabDropPlanner<TCommand> | undefined {
  // Registration ties the capture's command type to the same function identity.
  const capture = captures.get(planner)?.capture as (() => TabDropPlanner<TCommand>) | undefined;
  // An unavailable snapshot must follow the existing eager planner's
  // rejection path rather than throwing from pointer-down.
  try {
    return capture?.();
  } catch {
    return undefined;
  }
}
