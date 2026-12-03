import { describe, expect, it } from "vitest";
import { InvalidStatusTransitionError } from "../../../src/domain/common/errors.js";
import { costHistory, totalCosts, type CostItem } from "../../../src/domain/services/cost-history.js";
import { ServiceRecord, type ServiceDetails } from "../../../src/domain/services/service-record.js";
import { Renewal } from "../../../src/domain/vehicles/renewal.js";
import { brokenRule, Now, Today } from "../support/test-data.js";

function service(overrides: Partial<ServiceDetails> = {}): ServiceRecord {
  const details = { date: Today, odometer: 50_000, description: "Oil change", workshop: " ", labour: 100.1, parts: 200.2, ...overrides };
  return ServiceRecord.record(7, details, [1, 2], "user2", Now);
}

describe("a service record", () => {
  it("adds up its cost and names its plans", () => {
    const record = service();
    expect([record.cost, record.plans.map((p) => p.planId)]).toEqual([300.3, [1, 2]]);
    expect(record.state).toMatchObject({ vehicleId: 7, workshop: null, status: "Recorded", voidReason: null, recordedBy: "user2", recordedAt: Now });
  });

  it.each([
    [{ date: "2026-03-17" }, "date_in_future"],
    [{ description: "" }, "required"],
    [{ labour: -1 }, "out_of_range"],
    [{ parts: 10_000_001 }, "out_of_range"],
  ])("refuses %o", (details, code) => {
    expect(brokenRule(() => service(details))).toBe(code);
  });

  it("can be voided once, with a reason", () => {
    const record = service();
    expect(brokenRule(() => record.void(" "))).toBe("required");
    record.void("Wrong vehicle");
    expect(record.state).toMatchObject({ status: "Voided", voidReason: "Wrong vehicle" });
    expect(() => record.void("Again")).toThrow(InvalidStatusTransitionError);
  });
});

describe("a renewal", () => {
  it("keeps when the document expired before", () => {
    const details = { document: "Licence" as const, expiresOn: "2027-03-31", reference: " LIC-9 ", fee: 720 };
    const renewal = Renewal.record(7, details, "2026-03-31", "user1", Today);
    expect(renewal.state).toMatchObject({ previousExpiry: "2026-03-31", expiresOn: "2027-03-31", reference: "LIC-9", fee: 720, date: Today });
    expect(brokenRule(() => Renewal.record(7, { ...details, fee: -1 }, "2026-03-31", "user1", Today))).toBe("out_of_range");
  });
});

describe("the cost history", () => {
  const item = (date: string, kind: CostItem["kind"], labour: number, parts: number, fees = 0): CostItem => ({ date, kind, labour, parts, fees });
  const items = [
    item("2026-01-05", "PlannedService", 800, 450.5),
    item("2026-01-20", "Repair", 200, 99.5),
    item("2026-03-02", "Renewal", 0, 0, 700),
  ];

  it("splits the total into labour, parts, fees and repairs", () => {
    expect(totalCosts(items)).toEqual({ services: 2, labour: 1_000, parts: 550, fees: 700, total: 2_250, repairs: 299.5 });
    expect(totalCosts([])).toEqual({ services: 0, labour: 0, parts: 0, fees: 0, total: 0, repairs: 0 });
  });

  it("has every month of the period, also without costs", () => {
    const history = costHistory(items, "2026-01-01", "2026-03-31", 4_500);
    expect(history.months.map((m) => [m.month, m.total])).toEqual([
      ["2026-01", 1_550],
      ["2026-02", 0],
      ["2026-03", 700],
    ]);
    expect([history.total, history.costPerKm]).toEqual([2_250, 0.5]);
  });

  it("has no cost a kilometre for a vehicle that stood still", () => {
    expect(costHistory(items, "2026-01-01", "2026-03-31", 0).costPerKm).toBeNull();
  });
});
