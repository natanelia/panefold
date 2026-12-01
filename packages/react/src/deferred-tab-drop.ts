import type { WorkspaceCommandAdapter } from "./types";

type TabDropPlanner<TCommand> = NonNullable<WorkspaceCommandAdapter<TCommand>["planPanelTabDrop"]>;

// Only internally owned, snapshot-pure planners may opt in. Weak keys avoid
// retaining retired command adapters or exposing a new public adapter contract.
const captures = new WeakMap<object, () => unknown>();

export function registerDeferredTabDropPlanner<TCommand>(
  planner: TabDropPlanner<TCommand>,
  capture: () => TabDropPlanner<TCommand>,
): void {
  captures.set(planner, capture);
}

export function captureDeferredTabDropPlanner<TCommand>(
  planner: TabDropPlanner<TCommand>,
): TabDropPlanner<TCommand> | undefined {
  // Registration ties the capture's command type to the same function identity.
  const capture = captures.get(planner) as (() => TabDropPlanner<TCommand>) | undefined;
  // An unavailable snapshot must follow the existing eager planner's
  // rejection path rather than throwing from pointer-down.
  try {
    return capture?.();
  } catch {
    return undefined;
  }
}
