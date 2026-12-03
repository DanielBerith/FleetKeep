import { describe, expect, it } from "vitest";
import { NotFoundError } from "../../../src/domain/common/errors.js";
import { vehicleStatus } from "../../../src/domain/vehicles/vehicle-status.js";
import type { Vehicle } from "../../../src/domain/vehicles/vehicle.js";
import { brokenRule, check, Now, plan, Today, vehicle } from "../support/test-data.js";

describe("the status of a vehicle", () => {
  it.each([
    ["Roadworthy", []],
    ["Roadworthy", [check(), check({ isCritical: true })]],
    ["DueSoon", [check(), check({ state: "DueSoon", isCritical: true })]],
    ["Overdue", [check({ state: "Overdue" }), check({ state: "DueSoon" })]],
    ["Grounded", [check({ state: "Overdue" }), check({ state: "Overdue", isCritical: true })]],
  ] as const)("is %s", (status, checks) => {
    expect(vehicleStatus(checks)).toBe(status);
  });
});

describe("a vehicle", () => {
  const point = (date: string, odometer: number) => ({ date, odometer });
  const follow = (v: Vehicle, ...ids: number[]) => ids.forEach((id) => v.followPlan(plan({}, id), point("2026-01-10", 49_000)));
  const schedules = (v: Vehicle) => v.schedules.map(({ state }) => [state.planId, state.date, state.odometer]);

  it("has checks for its documents and its plans", () => {
    const v = vehicle({ licenceExpiry: "2026-03-20" });
    v.followPlan(plan({ isCritical: true }), point("2026-01-10", 45_000));
    const checks = v.checks(new Map([[1, plan({ isCritical: true })]]), Today, null);
    expect(checks.map((c) => [c.kind, c.name, c.state, c.isCritical, c.planId])).toEqual([
      ["Licence", "Licence", "DueSoon", true, null],
      ["Roadworthy", "Roadworthy certificate", "Ok", true, null],
      ["Service", "Minor service", "Ok", true, 1],
    ]);
    expect(checks[2]).toMatchObject({ dueOdometer: 55_000, kmLeft: 5_000 });
  });

  it("follows a plan once, and not from beyond its odometer", () => {
    const v = vehicle();
    follow(v, 1);
    expect(brokenRule(() => follow(v, 1))).toBe("plan_already_followed");
    expect(brokenRule(() => v.followPlan(plan({}, 2), point(Today, 50_001)))).toBe("service_after_odometer");
    const inactive = plan({}, 3);
    inactive.setActive(false);
    expect(brokenRule(() => v.followPlan(inactive, point(Today, 50_000)))).toBe("maintenance_plan_inactive");
    expect(v.planIds).toEqual([1]);
  });

  it("can leave a plan it follows", () => {
    const v = vehicle();
    follow(v, 1, 2);
    v.leavePlan(1);
    expect(v.planIds).toEqual([2]);
    expect(() => v.leavePlan(1)).toThrow(NotFoundError);
  });

  it("starts the schedule of the plans a service completed again", () => {
    const v = vehicle();
    follow(v, 1, 2);
    v.serviced([2], point("2026-03-01", 49_800));
    expect(schedules(v)).toEqual([
      [1, "2026-01-10", 49_000],
      [2, "2026-03-01", 49_800],
    ]);
    expect(brokenRule(() => v.serviced([3], point("2026-03-01", 49_800)))).toBe("plan_not_followed");
  });

  it("keeps the schedule of a later service when an earlier one is recorded late", () => {
    const v = vehicle();
    follow(v, 1);
    v.serviced([1], point("2026-03-01", 49_800));
    v.serviced([1], point("2026-02-01", 49_500));
    expect(schedules(v)).toEqual([[1, "2026-03-01", 49_800]]);
  });

  it("goes back to the service before, or to the start of the schedule", () => {
    const v = vehicle();
    follow(v, 1);
    v.serviced([1], point("2026-03-01", 49_800));
    v.rewind(1, point("2026-02-01", 49_500));
    expect(schedules(v)).toEqual([[1, "2026-02-01", 49_500]]);
    v.rewind(1, undefined);
    expect(schedules(v)).toEqual([[1, "2026-01-10", 49_000]]);
    v.rewind(1, point("2025-06-01", 40_000));
    expect(schedules(v)).toEqual([[1, "2026-01-10", 49_000]]);
    expect(() => v.rewind(2, undefined)).not.toThrow();
  });

  it("follows its latest reading and keeps at least one", () => {
    const v = vehicle();
    v.setOdometer(point("2026-03-17", 50_200));
    expect([v.state.odometer, v.state.readOn]).toEqual([50_200, "2026-03-17"]);
    expect(brokenRule(() => v.setOdometer(undefined))).toBe("reading_required");
  });

  it("renews a document to a later date", () => {
    const v = vehicle();
    expect(v.renew("Licence", "2028-01-31")).toBe("2027-01-31");
    expect(v.renew("Roadworthy", "2027-12-31")).toBe("2026-12-31");
    expect([v.state.licenceExpiry, v.state.roadworthyExpiry]).toEqual(["2028-01-31", "2027-12-31"]);
    expect(brokenRule(() => v.renew("Licence", "2028-01-31"))).toBe("renewal_not_later");
  });

  it("can go out of service and come back", () => {
    const v = vehicle();
    v.setActive(false);
    expect(brokenRule(() => v.ensureActive())).toBe("vehicle_inactive");
    expect(brokenRule(() => v.setActive(false))).toBe("vehicle_already_inactive");
    v.setActive(true);
    expect(() => v.ensureActive()).not.toThrow();
  });

  it.each([-1, 5_000_001, Number.NaN])("refuses to start at %s km", (odometer) => {
    expect(brokenRule(() => vehicle({}, odometer))).toBe("out_of_range");
  });
});

describe("refreshing a vehicle", () => {
  const about = { occurredAt: Now, vehicleId: 7, vehicleCode: "VAN-01" };
  const licence = (state: "Ok" | "DueSoon" | "Overdue") =>
    check({ kind: "Licence", name: "Licence", planId: null, isCritical: true, state, dueDate: "2026-04-01" });

  function following(): Vehicle {
    const v = vehicle();
    v.followPlan(plan(), { date: "2026-01-10", odometer: 49_000 });
    return v;
  }

  it("reports a service that comes due, and again once it is overdue", () => {
    const v = following();
    v.refresh([check({ state: "DueSoon", dueDate: "2026-04-01", dueOdometer: 60_000 })], Now);
    expect(v.dequeueEvents()).toEqual([{ type: "ServiceDue", ...about, planId: 1, dueDate: "2026-04-01", dueOdometer: 60_000 }]);
    v.refresh([check({ state: "Overdue" })], Now);
    expect(v.dequeueEvents()).toEqual([{ type: "ServiceOverdue", ...about, planId: 1 }]);
    expect(v.state.status).toBe("Overdue");
  });

  it("reports nothing twice and nothing that improved", () => {
    const v = following();
    v.refresh([check({ state: "Overdue" })], Now);
    v.dequeueEvents();
    v.refresh([check({ state: "Overdue" })], Now);
    v.refresh([check()], Now);
    expect([v.dequeueEvents(), v.state.status]).toEqual([[], "Roadworthy"]);
    v.refresh([check({ state: "Overdue" })], Now);
    expect(v.dequeueEvents()).toHaveLength(1);
  });

  it("reports an expiring document and then the grounded vehicle", () => {
    const v = vehicle();
    v.refresh([licence("DueSoon")], Now);
    expect(v.dequeueEvents()).toEqual([{ type: "LicenceExpiring", ...about, document: "Licence", expiresOn: "2026-04-01" }]);
    v.refresh([licence("Overdue")], Now);
    expect(v.dequeueEvents()).toEqual([{ type: "VehicleGrounded", ...about, reasons: ["Licence"] }]);
  });

  it("gives only the reasons that ground a vehicle", () => {
    const v = following();
    v.refresh([licence("Overdue"), check({ state: "Overdue" })], Now);
    const grounded = v.dequeueEvents().filter((event) => event.type === "VehicleGrounded");
    expect(grounded).toMatchObject([{ reasons: ["Licence"] }]);
  });
});
