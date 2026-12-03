import { describe, expect, it } from "vitest";
import { MaintenancePlan } from "../../../src/domain/plans/maintenance-plan.js";
import { brokenRule, Now, plan, YearlyPlan } from "../support/test-data.js";

describe("a maintenance plan", () => {
  it("has a code in capitals and starts active", () => {
    const created = MaintenancePlan.create(" minor ", { ...YearlyPlan, name: " Minor service " }, Now);
    expect(created.state).toMatchObject({ code: "MINOR", name: "Minor service", isActive: true, createdAt: Now });
  });

  it("needs an interval by distance or by months", () => {
    expect(brokenRule(() => plan({ intervalKm: null, intervalMonths: null }))).toBe("interval_required");
    expect(plan({ intervalKm: null }).state.intervalMonths).toBe(12);
    expect(plan({ intervalMonths: null }).state.intervalKm).toBe(10_000);
  });

  it("warns within the interval", () => {
    expect(brokenRule(() => plan({ warnKm: 10_000 }))).toBe("warning_too_early");
    expect(plan({ warnKm: 9_999 }).state.warnKm).toBe(9_999);
    expect(plan({ warnKm: 10_000, intervalKm: null }).state.warnKm).toBe(10_000);
  });

  it("takes no new vehicles once inactive", () => {
    const p = plan();
    p.setActive(false);
    expect(brokenRule(() => p.ensureActive())).toBe("maintenance_plan_inactive");
    expect(brokenRule(() => p.setActive(false))).toBe("maintenance_plan_already_inactive");
    p.setActive(true);
    expect(() => p.ensureActive()).not.toThrow();
  });

  it.each([
    [{ name: " " }, "required"],
    [{ name: "x".repeat(101) }, "too_long"],
  ])("refuses the details %o", (details, code) => {
    expect(brokenRule(() => plan(details))).toBe(code);
  });
});
