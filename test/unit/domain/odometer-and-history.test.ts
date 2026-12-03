import { describe, expect, it } from "vitest";
import { checkReading, dailyDistance } from "../../../src/domain/vehicles/odometer.js";
import { groundedDays, StatusChange } from "../../../src/domain/vehicles/status-history.js";
import type { VehicleStatus } from "../../../src/domain/vehicles/vehicle-status.js";
import { brokenRule, check, Now } from "../support/test-data.js";

const at = (date: string, odometer: number) => ({ date, odometer });

describe("an odometer reading", () => {
  const before = at("2026-03-01", 10_000);
  const after = at("2026-03-20", 12_000);

  it.each([10_000, 11_000, 12_000])("of %i km fits between its neighbours", (odometer) => {
    expect(() => checkReading(at("2026-03-10", odometer), before, after)).not.toThrow();
  });

  it("can't be below the one before", () => {
    expect(() => checkReading(at("2026-03-10", 9_999), before, after)).toThrow(/^The odometer was at 10,000 km on 2026-03-01; 9,999 km/);
    expect(brokenRule(() => checkReading(at("2026-03-10", 9_999), before, undefined))).toBe("odometer_backwards");
  });

  it("can't be above the one after", () => {
    expect(() => checkReading(at("2026-03-10", 12_001), before, after)).toThrow(/12,001 km on 2026-03-10 is more\.$/);
    expect(brokenRule(() => checkReading(at("2026-03-10", 12_001), undefined, after))).toBe("odometer_backwards");
  });

  it("can be anything for a vehicle without others", () => {
    expect(() => checkReading(at("2026-03-10", 0), undefined, undefined)).not.toThrow();
  });
});

describe("the distance a day", () => {
  it("is taken from the first and the last reading", () => {
    expect(dailyDistance([at("2026-01-01", 1_000), at("2026-01-04", 1_900), at("2026-01-31", 2_000)])).toBe(33.3);
  });

  it("needs readings at least a week apart", () => {
    expect(dailyDistance([])).toBeNull();
    expect(dailyDistance([at("2026-01-01", 1_000)])).toBeNull();
    expect(dailyDistance([at("2026-01-01", 1_000), at("2026-01-07", 2_000)])).toBeNull();
    expect(dailyDistance([at("2026-01-01", 1_000), at("2026-01-08", 1_700)])).toBe(100);
  });
});

describe("the status history", () => {
  const changed = (day: number, to: VehicleStatus) => ({ to, changedAt: new Date(Date.UTC(2026, 2, day, 3)) });
  const march = (changes: ReturnType<typeof changed>[]) => groundedDays(changes, "2026-03-01", "2026-03-31");

  it("names what was due or overdue when the status changed", () => {
    const checks = [check({ name: "Licence", state: "Overdue" }), check(), check({ name: "Brakes", state: "DueSoon" })];
    const { state } = StatusChange.record(7, "Roadworthy", "Grounded", checks, Now);
    expect(state).toMatchObject({ vehicleId: 7, from: "Roadworthy", to: "Grounded", reasons: "Licence, Brakes", changedAt: Now });
  });

  it.each([
    ["never grounded", [changed(5, "DueSoon"), changed(9, "Overdue")], 0],
    ["grounded until it was repaired", [changed(5, "Grounded"), changed(9, "Roadworthy")], 4],
    ["still grounded at the end", [changed(5, "Grounded")], 27],
    ["grounded twice", [changed(1, "Grounded"), changed(3, "Overdue"), changed(30, "Grounded")], 4],
    ["grounded and repaired on one day", [changed(5, "Grounded"), changed(5, "Roadworthy")], 0],
  ])("counts the days of a vehicle %s", (_case, changes, days) => {
    expect(march(changes)).toBe(days);
  });

  it("counts only the days within the period", () => {
    const early = { to: "Grounded" as const, changedAt: new Date("2026-01-10T03:00:00Z") };
    expect(march([early, changed(4, "Roadworthy")])).toBe(3);
    expect(march([early, { to: "Roadworthy", changedAt: new Date("2026-02-10T03:00:00Z") }])).toBe(0);
  });
});
