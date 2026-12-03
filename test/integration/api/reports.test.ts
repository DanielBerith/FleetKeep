import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ok } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("reports", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("give what a vehicle cost per month and per kilometre", async () => {
    const { vehicleId, planId } = await t.api.planned();
    await t.api.service(vehicleId, 50_000, { planIds: [planId] });
    t.goToDay(40);
    await t.api.service(vehicleId, 52_000, { date: "2026-04-20", labour: 100, parts: 100.5 });
    ok(await t.client.post(`/api/vehicles/${vehicleId}/renewals`, { document: "Licence", expiresOn: "2028-12-31", fee: 600 }), 201);
    const costs = await t.client.getOk(`/api/vehicles/${vehicleId}/costs?from=2026-03-01`);
    expect(costs).toMatchObject({ from: "2026-03-01", to: "2026-04-25", services: 2, labour: 900, parts: 500.5, fees: 600, total: 2_000.5 });
    expect(costs).toMatchObject({ repairs: 200.5, distance: 2_000, costPerKm: 1 });
    expect(costs.months.map((m: any) => [m.month, m.services, m.total])).toEqual([
      ["2026-03", 1, 1_200],
      ["2026-04", 1, 800.5],
    ]);
    const april = await t.client.getOk(`/api/vehicles/${vehicleId}/costs?from=2026-04-01&to=2026-04-30`);
    expect([april.total, april.distance]).toEqual([800.5, 2_000]);
  });

  it("cover the last year by default, also for a vehicle without costs", async () => {
    const { id } = await t.api.vehicle();
    const costs = await t.client.getOk(`/api/vehicles/${id}/costs`);
    expect(costs).toMatchObject({ from: "2025-03-17", to: "2026-03-16", total: 0, distance: 0, costPerKm: null });
    expect(costs.months).toHaveLength(13);
  });

  it("compare what the vehicles cost", async () => {
    const [a, b] = [await t.api.vehicle({ code: "A" }), await t.api.vehicle({ code: "B" })];
    await t.api.vehicle({ code: "C" });
    await t.api.service(a.id, 50_000, { labour: 10, parts: 0 });
    await t.api.service(b.id, 50_000);
    const { vehicles, total } = await t.client.getOk("/api/costs");
    expect([total, vehicles.map((v: any) => [v.vehicleCode, v.total])]).toEqual([
      1_210,
      [
        ["B", 1_200],
        ["A", 10],
      ],
    ]);
  });

  it("count the vehicles in each status and say why some are grounded", async () => {
    await t.api.vehicle();
    await t.api.vehicle({ licenceExpiry: "2026-03-20" });
    const grounded = await t.api.vehicle({ licenceExpiry: "2026-03-01", roadworthyExpiry: "2026-03-20" });
    const retired = await t.api.vehicle();
    ok(await t.client.post(`/api/vehicles/${retired.id}/deactivate`));
    expect(await t.client.getOk("/api/summary")).toEqual({
      vehicles: 3,
      byStatus: { Roadworthy: 1, DueSoon: 1, Overdue: 0, Grounded: 1 },
      grounded: [{ vehicleId: grounded.id, vehicleCode: grounded.code, reasons: ["Licence"] }],
    });
  });

  it("give the share of days a vehicle could drive", async () => {
    const { id } = await t.api.vehicle({ code: "A", licenceExpiry: "2026-03-20" });
    await t.api.vehicle({ code: "B" });
    for (const day of [5, 9]) {
      t.goToDay(day);
      await t.api.updateStatuses();
    }
    ok(await t.client.post(`/api/vehicles/${id}/renewals`, { document: "Licence", expiresOn: "2027-03-20" }), 201);
    t.goToDay(19);
    const report = await t.client.getOk("/api/availability?from=2026-01-01");
    expect(report).toMatchObject({ from: "2026-01-01", to: "2026-04-04", days: 40, groundedDays: 4, available: 90 });
    expect(report.vehicles.map((v: any) => [v.vehicleCode, v.days, v.groundedDays, v.available])).toEqual([
      ["A", 20, 4, 80],
      ["B", 20, 0, 100],
    ]);
    const early = await t.client.getOk("/api/availability?from=2026-01-01&to=2026-01-31");
    expect([early.days, early.available, early.vehicles]).toEqual([0, 100, []]);
  });
});
