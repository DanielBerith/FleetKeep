import { expect } from "vitest";
import { BusinessRuleError } from "../../../src/domain/common/errors.js";
import { MaintenancePlan, type PlanDetails } from "../../../src/domain/plans/maintenance-plan.js";
import type { Check } from "../../../src/domain/vehicles/vehicle-status.js";
import { Vehicle, type VehicleDetails } from "../../../src/domain/vehicles/vehicle.js";

/** Monday 16 March 2026, 09:00 UTC. */
export const Now = new Date("2026-03-16T09:00:00Z");
export const Today = "2026-03-16";

/** Every 10,000 km or 12 months, with a warning 1,000 km or 14 days before. */
export const YearlyPlan: PlanDetails = {
  name: "Minor service",
  intervalKm: 10_000,
  intervalMonths: 12,
  warnKm: 1_000,
  warnDays: 14,
  isCritical: false,
};

export function plan(overrides: Partial<PlanDetails> = {}, id = 1): MaintenancePlan {
  const created = MaintenancePlan.create(`PLAN-${id}`, { ...YearlyPlan, ...overrides }, Now);
  created.assignId(id);
  return created;
}

export function vehicle(overrides: Partial<VehicleDetails> = {}, odometer = 50_000): Vehicle {
  const details = { description: "Delivery van", licenceExpiry: "2027-01-31", roadworthyExpiry: "2026-12-31", ...overrides };
  const registered = Vehicle.register("VAN-01", details, { date: Today, odometer }, Now);
  registered.assignId(7);
  return registered;
}

export function check(overrides: Partial<Check> = {}): Check {
  return {
    kind: "Service",
    name: "Minor service",
    planId: 1,
    isCritical: false,
    state: "Ok",
    dueDate: null,
    dueOdometer: null,
    daysLeft: null,
    kmLeft: null,
    expectedDate: null,
    ...overrides,
  };
}

/** Runs <act> and returns the code of the rule it broke. */
export function brokenRule(act: () => unknown): string {
  try {
    act();
  } catch (error) {
    expect(error).toBeInstanceOf(BusinessRuleError);
    return (error as BusinessRuleError).code;
  }
  throw new Error("No rule was broken.");
}
