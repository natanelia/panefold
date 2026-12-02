import type { ResolvedLayout } from "@panefold/geometry";

export function mergeResolvedLayouts(
  main: ResolvedLayout,
  floating: readonly ResolvedLayout[],
): ResolvedLayout {
  const layouts = [main, ...floating];
  return {
    rootNodeId: main.rootNodeId,
    nodeRects: mergeRecords(layouts.map((layout) => layout.nodeRects)),
    groupRects: mergeRecords(layouts.map((layout) => layout.groupRects)),
    splitters: layouts.flatMap((layout) => layout.splitters),
    collapsedNodeIds: layouts.flatMap((layout) => layout.collapsedNodeIds),
    diagnostics: layouts.flatMap((layout) => layout.diagnostics),
  };
}

function mergeRecords<T>(records: readonly Readonly<Record<string, T>>[]): Record<string, T> {
  const hasPrototypeKey = records.some((record) => Object.hasOwn(record, "__proto__"));
  const merged: Record<string, T> = Object.assign(
    hasPrototypeKey ? (Object.create(null) as Record<string, T>) : {},
    ...records,
  );

  // Object.assign invokes the inherited __proto__ setter on a normal target.
  // Restore the ordinary record prototype after copying through a safe target.
  if (hasPrototypeKey) Object.setPrototypeOf(merged, Object.prototype);
  return merged;
}
