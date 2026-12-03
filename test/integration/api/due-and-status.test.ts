import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SystemActor } from "../../../src/application/common/ports.js";
import { DailyJob } from "../../../src/infrastructure/jobs/daily-job.js";
import { ok } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("the daily status update", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("moves a vehicle through the statuses as a document runs out", async () => {
    const { id, code } = await t.api.vehicle({ licenceExpiry: "2026-04-20" });
    const statuses: unknown[] = [];
    for (const day of [4, 5, 35, 36]) {
      t.goToDay(day);
      statuses.push((await t.api.updateStatuses()).changes);
    }
    const change = (from: string, to: string) => [{ vehicleId: id, vehicleCode: code, from, to }];
    expect(statuses).toEqual([[], change("Roadworthy", "DueSoon"), [], change("DueSoon", "Grounded")]);
    expect(t.events.events.map((e) => e.type)).toEqual(["LicenceExpiring", "VehicleGrounded"]);
  });

  it("reports a service that comes due and then goes overdue, once each", async () => {
    const { vehicleId, planId } = await t.api.planned({ intervalKm: null, intervalMonths: 1, warnDays: 7 });
    for (const day of [23, 24, 25, 31, 32, 33]) {
      t.goToDay(day);
      await t.api.updateStatuses();
    }
    expect(t.events.events.map((e) => e.type)).toEqual(["ServiceDue", "ServiceOverdue"]);
    expect(t.events.events[0]).toMatchObject({ vehicleId, planId, dueDate: "2026-04-16", dueOdometer: null });
    expect((await t.api.getVehicle(vehicleId)).status).toBe("Overdue");
  });

  it("grounds a vehicle that misses a critical service", async () => {
    const { vehicleId } = await t.api.planned({ name: "Brake inspection", intervalKm: 500, warnKm: 100, isCritical: true });
    expect(ok(await t.api.read(vehicleId, 50_501), 201).status).toBe("Grounded");
    expect(t.events.received("VehicleGrounded")).toMatchObject([{ reasons: ["Brake inspection"] }]);
    const history = (await t.client.getOk(`/api/vehicles/${vehicleId}/status-history`)).items;
    expect(history).toMatchObject([{ from: "Roadworthy", to: "Grounded", reasons: "Brake inspection" }]);
  });

  it("leaves vehicles out of service alone", async () => {
    const { id } = await t.api.vehicle({ licenceExpiry: "2026-04-01" });
    ok(await t.client.post(`/api/vehicles/${id}/deactivate`));
    t.events.clear();
    t.goToDay(60);
    expect(await t.api.updateStatuses()).toEqual({ date: "2026-05-15", vehicles: 0, changes: [] });
    expect(t.events.events).toEqual([]);
    expect(ok(await t.client.post(`/api/vehicles/${id}/activate`)).status).toBe("Grounded");
  });

  it("runs every day as the system", async () => {
    const { id } = await t.api.vehicle({ roadworthyExpiry: "2026-03-18" });
    const log: string[] = [];
    const job = new DailyJob({
      name: "Vehicle status update",
      clock: t.clock,
      minuteOfDay: 180,
      work: async () => `${(await t.app.services.fleet.updateStatuses(SystemActor)).changes.length} changed`,
      logger: { info: (message) => log.push(message), error: (message) => log.push(message) },
    });
    job.start();
    await t.clock.advanceTo(new Date("2026-03-19T03:00:00Z"));
    job.stop();
    expect(log.map((line) => line.split(": ")[1])).toEqual(["0 changed", "0 changed", "0 changed", "1 changed"]);
    const entries = (await t.client.getOk(`/api/audit?entityType=Vehicle&entityId=${id}&actor=system`)).items;
    expect(entries.map((e: any) => e.summary)).toEqual(["Status changed from DueSoon to Grounded"]);
  });
});

describe("the list of what is due soon", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  const due = async (query = "") => (await t.client.getOk(`/api/due?${query}`)).items.map((d: any) => [d.vehicleCode, d.kind, d.state, d.expectedDate]);

  it("has the overdue first and then what comes first", async () => {
    await t.api.vehicle({ code: "A", licenceExpiry: "2026-05-01", roadworthyExpiry: "2026-03-10" });
    await t.api.vehicle({ code: "B", licenceExpiry: "2026-03-20" });
    await t.api.vehicle({ code: "C", licenceExpiry: "2026-03-01" });
    expect(await due()).toEqual([
      ["C", "Licence", "Overdue", "2026-03-01"],
      ["A", "Roadworthy", "Overdue", "2026-03-10"],
      ["B", "Licence", "DueSoon", "2026-03-20"],
    ]);
    expect(await due("days=60")).toHaveLength(4);
    expect(await due("days=60&kind=Roadworthy")).toEqual([["A", "Roadworthy", "Overdue", "2026-03-10"]]);
    expect(await due("page=2&pageSize=2")).toEqual([["B", "Licence", "DueSoon", "2026-03-20"]]);
  });

  it("expects a service from how far the vehicle drives", async () => {
    const { vehicleId } = await t.api.planned({}, { code: "A" });
    t.goToDay(20);
    ok(await t.api.read(vehicleId, 54_000), 201);
    expect(await due()).toEqual([["A", "Service", "Ok", "2026-05-05"]]);
    expect(await due("days=29")).toEqual([]);
  });

  it("leaves out vehicles out of service", async () => {
    const { id } = await t.api.vehicle({ licenceExpiry: "2026-03-01" });
    ok(await t.client.post(`/api/vehicles/${id}/deactivate`));
    expect(await due()).toEqual([]);
  });
});
