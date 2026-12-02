import { describe, expect, it } from "vitest";

import { resolveSplitResizePreviewMode } from "../src/resize-preview";
import type {
  WorkspaceGroupView,
  WorkspaceNodeView,
  WorkspacePanelView,
  WorkspaceProjection,
} from "../src/types";

const visibleGroups = new Set(["group"]);

function createProjection(overrides: Partial<WorkspaceProjection> = {}): WorkspaceProjection {
  return {
    revision: "0",
    rootNodeId: "root",
    nodes: {
      root: { kind: "group", id: "root", groupId: "group" },
    },
    groups: {
      group: { id: "group", panelIds: ["panel"], selectedPanelId: "panel" },
    },
    panels: {
      panel: { id: "panel", type: "test", title: "Panel", resizeDelivery: "deferred" },
    },
    ...overrides,
  };
}

describe("resolveSplitResizePreviewMode", () => {
  it("uses the selected visible panel's resize delivery", () => {
    expect(resolveSplitResizePreviewMode("auto", createProjection(), "root", visibleGroups)).toBe(
      "separator",
    );
  });

  it("ignores a node inherited from the projection record prototype", () => {
    const inheritedNode: WorkspaceNodeView = {
      kind: "group",
      id: "inherited-node",
      groupId: "group",
    };
    const nodes = Object.create({ "inherited-node": inheritedNode }) as Record<
      string,
      WorkspaceNodeView
    >;

    expect(
      resolveSplitResizePreviewMode(
        "auto",
        createProjection({ nodes }),
        "inherited-node",
        visibleGroups,
      ),
    ).toBe("live");
  });

  it("ignores a group inherited from the projection record prototype", () => {
    const inheritedGroup: WorkspaceGroupView = {
      id: "inherited-group",
      panelIds: ["panel"],
      selectedPanelId: "panel",
    };
    const groups = Object.create({ "inherited-group": inheritedGroup }) as Record<
      string,
      WorkspaceGroupView
    >;
    const nodes: Record<string, WorkspaceNodeView> = {
      root: { kind: "group", id: "root", groupId: "inherited-group" },
    };

    expect(
      resolveSplitResizePreviewMode(
        "auto",
        createProjection({ nodes, groups }),
        "root",
        new Set(["inherited-group"]),
      ),
    ).toBe("live");
  });

  it("ignores a panel inherited from the projection record prototype", () => {
    const inheritedPanel: WorkspacePanelView = {
      id: "inherited-panel",
      type: "test",
      title: "Inherited panel",
      resizeDelivery: "deferred",
    };
    const panels = Object.create({ "inherited-panel": inheritedPanel }) as Record<
      string,
      WorkspacePanelView
    >;
    const groups: Record<string, WorkspaceGroupView> = {
      group: { id: "group", panelIds: ["inherited-panel"], selectedPanelId: "inherited-panel" },
    };

    expect(
      resolveSplitResizePreviewMode(
        "auto",
        createProjection({ groups, panels }),
        "root",
        visibleGroups,
      ),
    ).toBe("live");
  });

  it("preserves own prototype-sensitive node, group, and panel IDs", () => {
    const nodes = Object.fromEntries([
      ["__proto__", { kind: "group", id: "__proto__", groupId: "__proto__" }],
    ]) as Record<string, WorkspaceNodeView>;
    const groups = Object.fromEntries([
      ["__proto__", { id: "__proto__", panelIds: ["__proto__"], selectedPanelId: "__proto__" }],
    ]) as Record<string, WorkspaceGroupView>;
    const panels = Object.fromEntries([
      [
        "__proto__",
        { id: "__proto__", type: "test", title: "Panel", resizeDelivery: "deferred" },
      ],
    ]) as Record<string, WorkspacePanelView>;
    const projection = createProjection({
      rootNodeId: "__proto__",
      nodes,
      groups,
      panels,
    });

    expect(
      resolveSplitResizePreviewMode("auto", projection, "__proto__", new Set(["__proto__"])),
    ).toBe("separator");
  });
});
