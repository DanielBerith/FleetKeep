import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("the audit trail", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  async function audit(query: string): Promise<any[]> {
    return (await t.client.getOk(`/api/audit?${query}&pageSize=100`)).items;
  }

  it("records what happens to a vehicle and who did it", async () => {
    const { id } = await t.api.vehicle();
    const details = { description: "Panel van", licenceExpiry: "2026-03-01", roadworthyExpiry: "2027-12-31" };
    ok(await t.api.as("user2").client.put(`/api/vehicles/${id}`, details));
    const entries = await audit(`entityType=Vehicle&entityId=${id}`);
    expect(entries.map((e) => [e.summary, e.actor])).toEqual([
      ["Status changed from Roadworthy to Grounded", "user2"],
      ["Changed description, licenceExpiry", "user2"],
      ["Vehicle created", "user1"],
    ]);
    expect(entries[1].changes).toEqual({
      description: { from: "Delivery van", to: "Panel van" },
      licenceExpiry: { from: "2027-12-31", to: "2026-03-01" },
    });
  });

  it("records the plans a vehicle follows and the services that reset them", async () => {
    const { vehicleId, planId } = await t.api.planned();
    const service = await t.api.service(vehicleId, 50_300, { planIds: [planId] });
    ok(await t.api.as("user3").client.post(`/api/services/${service.id}/void`, { reason: "Wrong vehicle" }));
    const schedules = await audit("entityType=ServiceSchedule");
    expect(schedules.map((e) => [e.action, e.actor])).toEqual([
      ["Updated", "user3"],
      ["Updated", "user1"],
      ["Created", "user1"],
    ]);
    expect(schedules[1].changes).toEqual({ odometer: { from: 50_000, to: 50_300 } });
    const [voided, recorded] = await audit("entityType=ServiceRecord");
    expect(voided.changes).toEqual({ status: { from: "Recorded", to: "Voided" }, voidReason: { from: null, to: "Wrong vehicle" } });
    expect(Object.keys(recorded.changes)).not.toContain("planIds");
    expect((await audit("entityType=OdometerReading&action=deleted")).map((e) => e.actor)).toEqual(["user3"]);
  });

  it("filters by actor and time, and checks its filters", async () => {
    await t.api.plan();
    t.goToDay(2);
    await t.api.as("user8").plan();
    expect(await audit("actor=USER8")).toHaveLength(1);
    expect((await audit("from=2026-03-17")).map((e) => e.actor)).toEqual(["user8"]);
    expect((await audit("to=2026-03-17")).map((e) => e.actor)).toEqual(["user1"]);
    expect(fieldErrors(problem(await t.client.get("/api/audit?from=2026-03-20&to=2026-03-10"), 400), "to")).toEqual(["Must be on or after from."]);
  });

  it("calls a request without an actor anonymous", async () => {
    const payload = { code: "MINOR", name: "Minor service", intervalMonths: 12 };
    const response = await t.app.server.inject({ method: "POST", url: "/api/plans", payload });
    expect(response.statusCode).toBe(201);
    expect((await audit("entityType=MaintenancePlan&actor=anonymous")).map((e) => e.summary)).toEqual(["MaintenancePlan created"]);
  });
});
