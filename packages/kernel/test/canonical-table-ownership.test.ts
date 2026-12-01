import { getEntity } from "@panefold/model";
import { describe, expect, it } from "vitest";
import { canonicalizeWorkspace, reduceWorkspace, validateWorkspace } from "../src/index";
import { fixtureSnapshot, ids } from "./fixtures";

describe("canonical entity table ownership", () => {
  it("shares unchanged owned tables between reduction and canonicalization", () => {
    const reduced = reduceWorkspace(fixtureSnapshot(), {
      type: "select-panel",
      panelId: ids.panels[1],
    });
    if (!reduced.ok) throw new Error(reduced.error.message);

    const canonical = canonicalizeWorkspace(reduced.snapshot).snapshot;
    expect(canonical.panels).toBe(reduced.snapshot.panels);
    expect(canonical.groups).toBe(reduced.snapshot.groups);
    expect(canonical.surfaces).toBe(reduced.snapshot.surfaces);
    expect(canonical.nodes).toEqual(reduced.snapshot.nodes);
    expect(validateWorkspace(canonical)).toEqual([]);
  });

  it("rebuilds tables when canonicalization removes an empty transient group", () => {
    const reduced = reduceWorkspace(fixtureSnapshot(), {
      type: "move-panel",
      panelId: ids.panels[2],
      target: { groupId: ids.groups[0] },
    });
    if (!reduced.ok) throw new Error(reduced.error.message);

    const canonical = canonicalizeWorkspace(reduced.snapshot).snapshot;
    expect(canonical.panels).toBe(reduced.snapshot.panels);
    expect(canonical.groups).not.toBe(reduced.snapshot.groups);
    expect(getEntity(canonical.groups, ids.groups[1])).toBeUndefined();
    expect(validateWorkspace(canonical)).toEqual([]);
  });

  it("never shares an unowned caller table or its mutable nested records", () => {
    const initial = fixtureSnapshot();
    const original = getEntity(initial.panels, ids.panels[0]);
    if (original === undefined) throw new Error("Missing fixture panel");

    const parameters = { value: "before" };
    const panels = Object.freeze({
      ids: initial.panels.ids,
      byId: Object.freeze({
        ...initial.panels.byId,
        [ids.panels[0]]: Object.freeze({ ...original, parameters }),
      }),
    });
    const canonical = canonicalizeWorkspace(Object.freeze({ ...initial, panels })).snapshot;
    expect(canonical.panels).not.toBe(panels);
    parameters.value = "after";
    expect(getEntity(canonical.panels, ids.panels[0])?.parameters).toEqual({ value: "before" });
    expect(validateWorkspace(canonical)).toEqual([]);
  });
});
