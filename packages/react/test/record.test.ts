import { describe, expect, it } from "vitest";

import { getOwnRecordValue } from "../src/record";

describe("getOwnRecordValue", () => {
  it.each(["__proto__", "constructor", "toString"])(
    "does not expose inherited %s properties",
    (key) => {
      expect(getOwnRecordValue({}, key)).toBeUndefined();
    },
  );

  it("reads own prototype-sensitive keys", () => {
    const record = Object.fromEntries([
      ["__proto__", "prototype key"],
      ["constructor", "constructor key"],
      ["toString", "string key"],
    ]);

    expect(getOwnRecordValue(record, "__proto__")).toBe("prototype key");
    expect(getOwnRecordValue(record, "constructor")).toBe("constructor key");
    expect(getOwnRecordValue(record, "toString")).toBe("string key");
  });

  it("supports null-prototype records", () => {
    const record = Object.assign(Object.create(null) as Record<string, number>, {
      constructor: 1,
    });

    expect(getOwnRecordValue(record, "constructor")).toBe(1);
    expect(getOwnRecordValue(record, "toString")).toBeUndefined();
  });
});
