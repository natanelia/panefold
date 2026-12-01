// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { MotionCoordinator, type MotionPlan } from "../src";

const plan: MotionPlan = {
  targetId: "panel:map",
  channel: "layout",
  scopeId: "tx:1",
  keyframes: { opacity: [0, 1] },
  durationMs: 200,
  interruption: "replace",
};

function createMotionFixture() {
  let reject: (cause: unknown) => void = () => undefined;
  const finished = new Promise<void>((_resolve, rejectFinished) => {
    reject = rejectFinished;
  });
  const dispose = vi.fn();
  const onMotionError = vi.fn();
  const coordinator = new MotionCoordinator(
    {
      animate: () => ({ finished, cancel: vi.fn(), finish: vi.fn(), dispose }),
    },
    "productive",
    { onMotionError },
  );
  const element = document.createElement("div");
  const lease = coordinator.play(element, plan);
  return { coordinator, element, lease, reject, dispose, onMotionError };
}

describe("motion interruption ownership", () => {
  it("does not overwrite a replacement when the previous driver rejects late", async () => {
    const { coordinator, element, lease, reject, dispose, onMotionError } =
      createMotionFixture();

    const replacement = coordinator.play(element, {
      ...plan,
      scopeId: "tx:2",
      keyframes: { opacity: [1, 0.4] },
      durationMs: 0,
    });
    await replacement.finished;
    expect(element.style.opacity).toBe("0.4");

    reject(new Error("previous animation cancelled"));
    await Promise.resolve();

    expect(element.style.opacity).toBe("0.4");
    expect(lease.status).toBe("cancelled");
    expect(replacement.status).toBe("finished");
    expect(dispose).toHaveBeenCalledOnce();
    expect(onMotionError).not.toHaveBeenCalled();
    expect(coordinator.runningCount).toBe(0);
  });

  it.each([
    ["cancel", "cancelled"],
    ["finish", "finished"],
    ["skip", "skipped"],
    ["dispose", "disposed"],
  ] as const)("ignores a late rejection after %s", async (operation, status) => {
    const { element, lease, reject, dispose, onMotionError, coordinator } =
      createMotionFixture();
    lease[operation]();
    await lease.finished;
    element.style.opacity = "0.6";

    reject(new Error("driver settled after interruption"));
    await Promise.resolve();

    expect(element.style.opacity).toBe("0.6");
    expect(lease.status).toBe(status);
    expect(dispose).toHaveBeenCalledOnce();
    expect(onMotionError).not.toHaveBeenCalled();
    expect(coordinator.runningCount).toBe(0);
  });

  it("still recovers the final projection when the active driver fails", async () => {
    const { element, lease, reject, dispose, onMotionError, coordinator } =
      createMotionFixture();
    const cause = new Error("active driver failed");
    reject(cause);
    await lease.finished;

    expect(element.style.opacity).toBe("1");
    expect(lease.status).toBe("failed");
    expect(dispose).toHaveBeenCalledOnce();
    expect(onMotionError).toHaveBeenCalledExactlyOnceWith({ plan, cause });
    expect(coordinator.runningCount).toBe(0);
  });
});
