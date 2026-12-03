import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startApp, type TestApp } from "../support/harness.js";

const count = (responses: { status: number }[], status: number) => responses.filter((r) => r.status === status).length;

describe("requests at the same moment", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("never let the odometer go backwards", async () => {
    const { id } = await t.api.vehicle();
    const responses = await Promise.all([50_900, 50_100, 50_500, 51_000].map((odometer) => t.api.read(id, odometer)));
    expect(count(responses, 201) + count(responses, 422)).toBe(4);
    const readings = (await t.client.getOk(`/api/vehicles/${id}/readings`)).items;
    const byTime = [...readings].sort((a, b) => a.id - b.id).map((r) => r.odometer);
    expect(byTime).toEqual([...byTime].sort((a, b) => a - b));
    expect((await t.api.getVehicle(id)).odometer).toBe(51_000);
  });

  it("void a service once", async () => {
    const { id } = await t.api.vehicle();
    const service = await t.api.service(id, 50_100);
    const voids = await Promise.all(Array.from({ length: 3 }, () => t.client.post(`/api/services/${service.id}/void`, { reason: "Mistake" })));
    expect([count(voids, 200), count(voids, 409)]).toEqual([1, 2]);
  });

  it("register a code and report a grounded vehicle once", async () => {
    const vehicles = await Promise.all(Array.from({ length: 4 }, () => t.api.postVehicle({ code: "VAN-1", licenceExpiry: "2026-03-17" })));
    expect([count(vehicles, 201), count(vehicles, 409)]).toEqual([1, 3]);
    t.goToDay(2);
    await Promise.all(Array.from({ length: 4 }, () => t.api.updateStatuses()));
    expect(t.events.received("VehicleGrounded")).toHaveLength(1);
  });
});
