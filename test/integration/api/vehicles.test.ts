import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { startApp, Today, type TestApp } from "../support/harness.js";

describe("vehicles", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });

  afterAll(async () => {
    await t.close();
  });

  const readings = async (id: number) => (await t.client.getOk(`/api/vehicles/${id}/readings`)).items;

  it("are registered with their first odometer reading", async () => {
    const response = await t.api.postVehicle({ code: "van-1" });
    const vehicle = created(response);
    expect(response.location).toBe(`/api/vehicles/${vehicle.id}`);
    expect(vehicle).toMatchObject({ code: "VAN-1", odometer: 50_000, readOn: Today, status: "Roadworthy", isActive: true });
    expect(vehicle.checks.map((c: any) => [c.kind, c.state])).toEqual([
      ["Licence", "Ok"],
      ["Roadworthy", "Ok"],
    ]);
    expect(await readings(vehicle.id)).toMatchObject([{ odometer: 50_000, date: Today, serviceId: null, recordedBy: "user1" }]);
    problem(await t.api.postVehicle({ code: "VAN-1" }), 409);
  });

  it("are grounded from the start with an expired document", async () => {
    const vehicle = await t.api.vehicle({ roadworthyExpiry: "2026-03-15" });
    expect(vehicle.status).toBe("Grounded");
    expect(t.events.received("VehicleGrounded")).toMatchObject([{ vehicleId: vehicle.id, reasons: ["Roadworthy certificate"] }]);
  });

  it.each([
    [{ code: "" }, "code"],
    [{ description: " " }, "description"],
    [{ odometer: -1 }, "odometer"],
    [{ odometer: 10.5 }, "odometer"],
    [{ licenceExpiry: "2026-02-30" }, "licenceExpiry"],
    [{ roadworthyExpiry: null }, "roadworthyExpiry"],
  ])("refuse %o", async (request, field) => {
    expect(fieldErrors(problem(await t.api.postVehicle(request), 400), field)).not.toEqual([]);
  });

  it("can have a wrong expiry date corrected", async () => {
    const { id } = await t.api.vehicle({ licenceExpiry: "2025-03-31" });
    const details = { description: "Panel van", licenceExpiry: "2026-03-31", roadworthyExpiry: "2027-12-31" };
    expect(ok(await t.client.put(`/api/vehicles/${id}`, details))).toMatchObject({ description: "Panel van", status: "DueSoon" });
    expect((await t.client.getOk(`/api/vehicles/${id}/renewals`)).items).toEqual([]);
  });

  it("have their documents renewed, with a history", async () => {
    const { id } = await t.api.vehicle({ licenceExpiry: "2026-03-10" });
    const renewal = { document: "Licence", expiresOn: "2027-03-10", reference: "LIC-1", fee: 720.5 };
    expect(created(await t.client.post(`/api/vehicles/${id}/renewals`, renewal))).toMatchObject({ status: "Roadworthy", licenceExpiry: "2027-03-10" });
    expect((await t.client.getOk(`/api/vehicles/${id}/renewals`)).items).toMatchObject([{ ...renewal, previousExpiry: "2026-03-10", date: Today }]);
    expect(problem(await t.client.post(`/api/vehicles/${id}/renewals`, renewal), 422).code).toBe("renewal_not_later");
    const wrong = problem(await t.client.post(`/api/vehicles/${id}/renewals`, { document: "Insurance", expiresOn: "soon", fee: -5 }), 400);
    expect(Object.keys(wrong.errors)).toEqual(["document", "expiresOn", "fee"]);
  });

  it("follow a plan from their last service", async () => {
    const [plan, vehicle] = [await t.api.plan(), await t.api.vehicle()];
    const { checks } = await t.api.follow(vehicle.id, plan.id, { lastServiceOn: "2025-09-01", lastServiceOdometer: 41_500 });
    expect(checks[2]).toMatchObject({ planId: plan.id, dueOdometer: 51_500, dueDate: "2026-09-01", kmLeft: 1_500, state: "Ok" });
    const url = `/api/vehicles/${vehicle.id}/plans`;
    expect(problem(await t.client.post(url, { planId: plan.id }), 422).code).toBe("plan_already_followed");
    expect(problem(await t.client.post(url, { planId: plan.id, lastServiceOn: "2026-03-17" }), 422).code).toBe("date_in_future");
    problem(await t.client.post(url, { planId: 99_999 }), 404);
    expect(ok(await t.client.delete(`${url}/${plan.id}`)).checks).toHaveLength(2);
    problem(await t.client.delete(`${url}/${plan.id}`), 404);
  });

  it("keep their status and take no readings while out of service", async () => {
    const { vehicleId } = await t.api.planned({ intervalKm: 300, warnKm: 0 });
    expect(ok(await t.client.post(`/api/vehicles/${vehicleId}/deactivate`)).isActive).toBe(false);
    expect(problem(await t.api.read(vehicleId, 51_000), 422).code).toBe("vehicle_inactive");
    expect(problem(await t.api.postService(vehicleId, 51_000), 422).code).toBe("vehicle_inactive");
    ok(await t.client.post(`/api/vehicles/${vehicleId}/renewals`, { document: "Licence", expiresOn: "2029-01-01" }), 201);
    ok(await t.client.post(`/api/vehicles/${vehicleId}/activate`));
    expect(ok(await t.api.read(vehicleId, 51_000), 201).status).toBe("Overdue");
  });

  it("are listed by status, plan, search and whether they are in service", async () => {
    const { vehicleId, planId } = await t.api.planned({}, { code: "BUS-7", description: "Staff minibus", licenceExpiry: "2026-03-20" });
    const ids = async (query: string) => (await t.client.getOk(`/api/vehicles?${query}&pageSize=100`)).items.map((v: any) => v.id);
    expect(await ids("search=minibus")).toEqual([vehicleId]);
    expect(await ids("search=bus-7&status=DueSoon")).toEqual([vehicleId]);
    expect(await ids("search=bus-7&status=Grounded")).toEqual([]);
    expect(await ids(`planId=${planId}`)).toEqual([vehicleId]);
    expect(await ids("search=bus-7&isActive=false")).toEqual([]);
  });

  it("page their list", async () => {
    const page = await t.client.getOk("/api/vehicles?page=2&pageSize=2");
    expect(page).toMatchObject({ page: 2, pageSize: 2 });
    expect(page.items).toHaveLength(2);
    expect(page.totalCount).toBeGreaterThan(4);
  });
});
