import { describe, expect, it } from "vitest";
import { documentDue, serviceDue, type ServiceInterval } from "../../../src/domain/plans/service-due.js";
import { Today, YearlyPlan } from "../support/test-data.js";

const last = { date: "2026-01-10", odometer: 50_000 };

function due(odometer: number, today = Today, interval: Partial<ServiceInterval> = {}, dailyKm: number | null = null) {
  return serviceDue({ ...YearlyPlan, ...interval }, last, odometer, today, dailyKm);
}

describe("a planned service", () => {
  it("is due after the distance and after the months, counted from the last one", () => {
    expect(due(52_000)).toEqual({
      state: "Ok",
      dueDate: "2027-01-10",
      dueOdometer: 60_000,
      daysLeft: 300,
      kmLeft: 8_000,
      expectedDate: "2027-01-10",
    });
  });

  it.each([
    [58_999, "Ok"],
    [59_000, "DueSoon"],
    [60_000, "DueSoon"],
    [60_001, "Overdue"],
  ])("at %i km is %s by distance", (odometer, state) => {
    expect(due(odometer).state).toBe(state);
  });

  it.each([
    ["2026-12-26", "Ok"],
    ["2026-12-27", "DueSoon"],
    ["2027-01-10", "DueSoon"],
    ["2027-01-11", "Overdue"],
  ])("on %s is %s by date", (today, state) => {
    expect(due(51_000, today).state).toBe(state);
  });

  it("goes by whichever comes first", () => {
    expect(due(60_500, "2026-06-01")).toMatchObject({ state: "Overdue", daysLeft: 223, kmLeft: -500 });
    expect(due(51_000, "2027-03-01")).toMatchObject({ state: "Overdue", daysLeft: -50, kmLeft: 9_000 });
  });

  it("can go by distance only or by months only", () => {
    expect(due(50_500, "2031-01-01", { intervalMonths: null })).toMatchObject({ state: "Ok", dueDate: null, daysLeft: null });
    expect(due(900_000, Today, { intervalKm: null })).toMatchObject({ state: "Ok", dueOdometer: null, kmLeft: null });
  });

  it("is due on the last day of a shorter month", () => {
    const interval = { ...YearlyPlan, intervalKm: null, intervalMonths: 6 };
    expect(serviceDue(interval, { date: "2025-08-31", odometer: 0 }, 0, Today, null).dueDate).toBe("2026-02-28");
  });

  it("is expected on the day the vehicle reaches the distance, if that is earlier", () => {
    expect(due(52_000, Today, {}, 100).expectedDate).toBe("2026-06-04");
    expect(due(52_000, Today, {}, 10).expectedDate).toBe("2027-01-10");
    expect(due(61_000, Today, {}, 100).expectedDate).toBe(Today);
    expect(due(52_000, Today, { intervalMonths: null }, 0).expectedDate).toBeNull();
  });
});

describe("a document", () => {
  it.each([
    ["2026-03-15", "Overdue", -1],
    ["2026-03-16", "DueSoon", 0],
    ["2026-04-15", "DueSoon", 30],
    ["2026-04-16", "Ok", 31],
  ])("that expires on %s is %s", (expiresOn, state, daysLeft) => {
    expect(documentDue(expiresOn, Today, 30)).toMatchObject({ state, daysLeft, dueDate: expiresOn, kmLeft: null });
  });
});
