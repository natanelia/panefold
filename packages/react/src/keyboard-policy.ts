type ManipulationKeyEvent = Pick<
  KeyboardEvent,
  "defaultPrevented" | "altKey" | "ctrlKey" | "metaKey"
>;

/**
 * Splitter, floating-frame and gesture-cancellation keys share this boundary.
 * Shift remains available for larger steps or Escape; each caller owns its key,
 * focus and session checks. Pass composition explicitly because React exposes
 * it on nativeEvent while the document listener receives a native event.
 */
export function allowsWorkspaceManipulationKey(
  event: ManipulationKeyEvent,
  isComposing: boolean,
): boolean {
  return (
    !event.defaultPrevented && !isComposing && !event.altKey && !event.ctrlKey && !event.metaKey
  );
}
