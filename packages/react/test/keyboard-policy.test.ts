import { describe, expect, it } from "vitest";
import { allowsWorkspaceManipulationKey } from "../src/keyboard-policy";

const unclaimed = {
  defaultPrevented: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
};

describe("workspace manipulation keyboard policy", () => {
  it.each([false, true])("allows an unclaimed key with Shift=%s", (shiftKey) => {
    const event = { ...unclaimed, shiftKey };
    expect(allowsWorkspaceManipulationKey(event, false)).toBe(true);
  });

  it.each(["defaultPrevented", "altKey", "ctrlKey", "metaKey"] as const)(
    "ignores a key with %s",
    (flag) => {
      expect(allowsWorkspaceManipulationKey({ ...unclaimed, [flag]: true }, false)).toBe(false);
    },
  );

  it("ignores keys during composition", () => {
    expect(allowsWorkspaceManipulationKey(unclaimed, true)).toBe(false);
  });
});
