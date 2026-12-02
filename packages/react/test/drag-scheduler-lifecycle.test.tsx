// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SurfaceFrameScheduler } from "@panefold/motion";
import { createWorkspace } from "@panefold/runtime";
import { FloatingSurfaceFrame } from "../src/floating-surface";
import { ENGLISH_WORKSPACE_MESSAGES } from "../src/messages";
import { WorkspaceProvider, WorkspaceSurface } from "../src/model";
import type { WorkspacePanelRegistry } from "../src/types";
import { modelBounds, modelFixture } from "./model-fixture";

const panels: WorkspacePanelRegistry = {
  "test.panel": { render: ({ panel }) => <p>{panel.title}</p> },
};

afterEach(cleanup);

function manualFrames() {
  let pending: FrameRequestCallback | undefined;
  let handle = 0;
  const scheduler = new SurfaceFrameScheduler({
    requestFrame(callback) {
      pending = callback;
      return ++handle;
    },
    cancelFrame() {
      pending = undefined;
    },
  });
  return {
    scheduler,
    hasPendingFrame() {
      return pending !== undefined;
    },
    flush() {
      const callback = pending;
      pending = undefined;
      callback?.(16);
    },
  };
}

function installPointerCapture(element: HTMLElement) {
  let captured: number | undefined;
  element.setPointerCapture = (id) => {
    captured = id;
  };
  element.hasPointerCapture = (id) => captured === id;
  element.releasePointerCapture = (id) => {
    if (captured === id) captured = undefined;
  };
}

function groupHandle(container: HTMLElement) {
  const handle = container.querySelector<HTMLElement>('[data-workspace-group-drag-handle="left"]');
  if (!handle) throw new Error("Missing group drag handle");
  return handle;
}

describe("drag session ownership when replacing the frame scheduler", () => {
  for (const kind of ["panel", "group"] as const) {
    it.each(["armed", "dragging"] as const)(
      `clears a %s ${kind} gesture and permits the other gesture to start`,
      (phase) => {
        const workspace = createWorkspace({ initialSnapshot: modelFixture() });
        const first = manualFrames();
        const second = manualFrames();
        const initial = workspace.getSnapshot();
        function App({ scheduler }: { readonly scheduler: SurfaceFrameScheduler }) {
          return (
            <WorkspaceProvider workspace={workspace}>
              <WorkspaceSurface
                panels={panels}
                layoutBounds={modelBounds}
                workspaceLabel="Drag workspace"
                motion="off"
                frameScheduler={scheduler}
              />
            </WorkspaceProvider>
          );
        }
        try {
          const view = render(<App scheduler={first.scheduler} />);
          const root = screen.getByLabelText("Drag workspace");
          const tab = screen.getByRole("tab", { name: "A" });
          const group = groupHandle(view.container);
          const source = kind === "panel" ? tab : group;
          const other = kind === "panel" ? group : tab;
          const state = kind === "panel" ? "panelDragState" : "groupDragState";
          const otherState = kind === "panel" ? "groupDragState" : "panelDragState";
          const overlay = `[data-workspace-${kind}-drag]`;
          installPointerCapture(source);
          installPointerCapture(other);

          fireEvent.pointerDown(source, { button: 0, pointerId: 21, clientX: 100, clientY: 20 });
          expect(root.dataset[state]).toBe("armed");
          if (phase === "dragging") {
            fireEvent.pointerMove(source, { pointerId: 21, clientX: 750, clientY: 350 });
            act(() => first.flush());
            expect(root.dataset[state]).toBe("dragging");
            expect(view.container.querySelector(overlay)).not.toBeNull();
          }
          expect(source.hasPointerCapture(21)).toBe(true);
          fireEvent.pointerMove(source, { pointerId: 21, clientX: 740, clientY: 340 });
          expect(first.hasPendingFrame()).toBe(true);
          expect(root.dataset[state]).toBe(phase);

          view.rerender(<App scheduler={second.scheduler} />);

          expect(root.dataset[state]).toBe("idle");
          expect(first.hasPendingFrame()).toBe(false);
          expect(source.hasPointerCapture(21)).toBe(false);
          expect(view.container.querySelector(overlay)).toBeNull();
          act(() => first.flush());
          fireEvent.pointerUp(source, { pointerId: 21, clientX: 750, clientY: 350 });
          expect(workspace.getSnapshot()).toBe(initial);

          fireEvent.pointerDown(other, { button: 0, pointerId: 22, clientX: 100, clientY: 20 });
          expect(root.dataset[otherState]).toBe("armed");
          expect(other.hasPointerCapture(22)).toBe(true);
          fireEvent.pointerCancel(other, { pointerId: 22 });
          expect(root.dataset[otherState]).toBe("idle");
          expect(other.hasPointerCapture(22)).toBe(false);
          expect(workspace.getSnapshot()).toBe(initial);
          view.unmount();
        } finally {
          workspace.dispose();
        }
      },
    );
  }
});

describe("splitter session ownership when replacing the frame scheduler", () => {
  it.each(["armed", "separator", "live"] as const)(
    "cancels %s resize without committing and allows another gesture",
    (phase) => {
      const workspace = createWorkspace({ initialSnapshot: modelFixture() });
      const first = manualFrames();
      const second = manualFrames();
      const initial = workspace.getSnapshot();
      function App({ scheduler }: { readonly scheduler: SurfaceFrameScheduler }) {
        return (
          <WorkspaceProvider workspace={workspace}>
            <WorkspaceSurface
              panels={panels}
              layoutBounds={modelBounds}
              workspaceLabel="Resize workspace"
              motion="off"
              resizePreviewMode={phase === "live" ? "live" : "separator"}
              frameScheduler={scheduler}
            />
          </WorkspaceProvider>
        );
      }
      try {
        const view = render(<App scheduler={first.scheduler} />);
        const splitter = screen.getByRole("separator");
        const marker = view.container.querySelector<HTMLDivElement>(
          "[data-workspace-resize-preview]",
        );
        if (!marker) throw new Error("Missing resize preview");
        const initialPosition = splitter.dataset.inlineStart;
        installPointerCapture(splitter);

        fireEvent.pointerDown(splitter, { button: 0, pointerId: 31, clientX: 420, clientY: 200 });
        expect(splitter.dataset.resizeState).not.toBe("idle");
        expect(splitter.hasPointerCapture(31)).toBe(true);
        if (phase !== "armed") {
          fireEvent.pointerMove(splitter, { pointerId: 31, clientX: 620, clientY: 200 });
          act(() => first.flush());
          expect(splitter.dataset.resizeState).toBe("resizing");
          if (phase === "separator") {
            expect(marker.hidden).toBe(false);
          } else {
            expect(splitter.dataset.inlineStart).not.toBe(initialPosition);
          }
        }
        fireEvent.pointerMove(splitter, { pointerId: 31, clientX: 650, clientY: 200 });
        expect(first.hasPendingFrame()).toBe(true);

        view.rerender(<App scheduler={second.scheduler} />);

        expect(first.hasPendingFrame()).toBe(false);
        expect(splitter.hasPointerCapture(31)).toBe(false);
        expect({
          state: splitter.dataset.resizeState,
          markerHidden: marker.hidden,
          position: splitter.dataset.inlineStart,
        }).toEqual({ state: "idle", markerHidden: true, position: initialPosition });
        act(() => first.flush());
        fireEvent.pointerUp(splitter, { pointerId: 31, clientX: 650, clientY: 200 });
        expect(workspace.getSnapshot()).toBe(initial);

        fireEvent.pointerDown(splitter, { button: 0, pointerId: 32, clientX: 420, clientY: 200 });
        expect(splitter.dataset.resizeState).not.toBe("idle");
        expect(splitter.hasPointerCapture(32)).toBe(true);
        fireEvent.pointerCancel(splitter, { pointerId: 32 });
        expect(splitter.dataset.resizeState).toBe("idle");
        expect(workspace.getSnapshot()).toBe(initial);
        view.unmount();
      } finally {
        workspace.dispose();
      }
    },
  );
});

describe("floating session ownership when replacing the frame scheduler", () => {
  it.each(["armed", "move", "resize", "move with updated bounds"] as const)(
    "cancels %s manipulation and restores committed bounds",
    (phase) => {
      const first = manualFrames();
      const second = manualFrames();
      const bounds = { x: 100, y: 100, width: 320, height: 240 };
      const surface = { id: "floating", rootNodeId: "root", bounds, maximized: false };
      const onMove = vi.fn(() => ({ status: "unknown" as const }));
      const onResize = vi.fn(() => ({ status: "unknown" as const }));

      function App({
        scheduler,
        committedBounds = bounds,
      }: {
        readonly scheduler: SurfaceFrameScheduler;
        readonly committedBounds?: typeof bounds;
      }) {
        return (
          <FloatingSurfaceFrame
            surface={{ ...surface, bounds: committedBounds }}
            bounds={committedBounds}
            projectionRevision={committedBounds === bounds ? "0" : "1"}
            title="Floating"
            active
            frontmost
            zIndex={1}
            viewportWidth={1000}
            viewportHeight={600}
            scheduler={scheduler}
            scheduleKey="floating"
            messages={ENGLISH_WORKSPACE_MESSAGES}
            onMove={onMove}
            onResize={onResize}
          />
        );
      }

      const view = render(<App scheduler={first.scheduler} />);
      const frame = view.container.querySelector<HTMLElement>("[data-workspace-floating-surface]");
      const source = frame?.querySelector<HTMLElement>(
        phase === "resize" ? '[data-resize-edge="right"]' : ".pf-floating-titlebar",
      );
      if (!frame || !source) throw new Error("Missing floating frame or manipulation handle");
      const geometry = () => [
        frame.style.left,
        frame.style.top,
        frame.style.width,
        frame.style.height,
      ];
      const committed = geometry();
      installPointerCapture(source);

      fireEvent.pointerDown(source, { button: 0, pointerId: 41, clientX: 420, clientY: 200 });
      expect(frame.dataset.floatingManipulation).not.toBe("idle");
      expect(source.hasPointerCapture(41)).toBe(true);
      fireEvent.pointerMove(source, { pointerId: 41, clientX: 500, clientY: 240 });
      if (phase !== "armed") {
        act(() => first.flush());
        expect(geometry()).not.toEqual(committed);
      }
      view.rerender(<App scheduler={first.scheduler} />);
      expect(source.hasPointerCapture(41)).toBe(true);
      fireEvent.pointerMove(source, { pointerId: 41, clientX: 540, clientY: 260 });
      expect(first.hasPendingFrame()).toBe(true);

      const updatedBounds = phase === "move with updated bounds" ? { ...bounds, y: 120 } : bounds;
      const expectedCommitted =
        phase === "move with updated bounds" ? ["100px", "120px", "320px", "240px"] : committed;
      view.rerender(<App scheduler={second.scheduler} committedBounds={updatedBounds} />);

      expect(first.hasPendingFrame()).toBe(false);
      expect(source.hasPointerCapture(41)).toBe(false);
      expect(frame.dataset.floatingManipulation).toBe("idle");
      expect(geometry()).toEqual(expectedCommitted);
      act(() => first.flush());
      fireEvent.pointerUp(source, { pointerId: 41, clientX: 540, clientY: 260 });
      expect(onMove).not.toHaveBeenCalled();
      expect(onResize).not.toHaveBeenCalled();

      fireEvent.pointerDown(source, { button: 0, pointerId: 42, clientX: 420, clientY: 200 });
      expect(source.hasPointerCapture(42)).toBe(true);
      fireEvent.pointerMove(source, { pointerId: 42, clientX: 500, clientY: 240 });
      expect(second.hasPendingFrame()).toBe(true);
      act(() => second.flush());
      expect(geometry()).not.toEqual(expectedCommitted);
      fireEvent.pointerCancel(source, { pointerId: 42 });
      expect(source.hasPointerCapture(42)).toBe(false);
      expect(frame.dataset.floatingManipulation).toBe("idle");
      expect(geometry()).toEqual(expectedCommitted);
      expect(onMove).not.toHaveBeenCalled();
      expect(onResize).not.toHaveBeenCalled();
      view.unmount();
    },
  );
});
