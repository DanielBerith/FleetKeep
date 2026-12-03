import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { startApp, Today, type TestApp } from "../support/harness.js";

describe("services", () => {
  let t: TestApp;
  let vehicleId: number;
  let planId: number;

  beforeEach(async () => {
    t = await startApp();
    ({ vehicleId, planId } = await t.api.planned());
  });

  afterEach(async () => {
    await t.close();
  });

  const check = async () => (await t.api.getVehicle(vehicleId)).checks[2];
  const voidService = (id: number, reason = "Entered for the wrong vehicle") => t.client.post(`/api/services/${id}/void`, { reason });

  it("reset the schedule of the plans they complete", async () => {
    t.goToDay(60);
    expect(ok(await t.api.read(vehicleId, 60_500), 201).status).toBe("Overdue");
    const response = await t.api.postService(vehicleId, 60_600, { date: "2026-05-15", planIds: [planId], workshop: "Workshop A" });
    const service = created(response);
    expect(response.location).toBe(`/api/services/${service.id}`);
    expect(service).toMatchObject({ vehicleId, workshop: "Workshop A", cost: 1_200, voidReason: null, plans: [{ planId }] });
    expect(await t.api.getVehicle(vehicleId)).toMatchObject({ odometer: 60_600, readOn: "2026-05-15", status: "Roadworthy" });
    expect(await check()).toMatchObject({ dueOdometer: 70_600, dueDate: "2027-05-15", state: "Ok" });
  });

  it("without a plan are repairs and reset nothing", async () => {
    await t.api.service(vehicleId, 50_100);
    expect(await check()).toMatchObject({ dueOdometer: 60_000 });
  });

  it("complete only plans the vehicle follows", async () => {
    const other = await t.api.plan();
    expect(problem(await t.api.postService(vehicleId, 50_100, { planIds: [planId, other.id] }), 422).code).toBe("plan_not_followed");
    expect((await t.client.getOk("/api/services")).items).toEqual([]);
    expect((await t.api.getVehicle(vehicleId)).odometer).toBe(50_000);
  });

  it("keep to the odometer", async () => {
    expect(problem(await t.api.postService(vehicleId, 49_999), 422).code).toBe("odometer_backwards");
    expect(problem(await t.api.postService(vehicleId, 50_100, { date: "2026-03-17" }), 422).code).toBe("date_in_future");
  });

  it.each([
    [{ date: "yesterday" }, "date"],
    [{ description: "" }, "description"],
    [{ labour: -1 }, "labour"],
    [{ parts: 10.005 }, "parts"],
    [{ planIds: [0] }, "planIds"],
  ])("refuse %o", async (request, field) => {
    const body = problem(await t.api.postService(vehicleId, 50_100, request), 400);
    expect(fieldErrors(body, field), JSON.stringify(body.errors)).not.toEqual([]);
  });

  it("can be voided, which takes back the reading, the schedule and the cost", async () => {
    const first = await t.api.service(vehicleId, 50_000, { planIds: [planId] });
    t.goToDay(30);
    const second = await t.api.service(vehicleId, 53_000, { date: "2026-04-15", planIds: [planId] });
    expect(await check()).toMatchObject({ dueOdometer: 63_000 });
    expect(ok(await voidService(second.id))).toMatchObject({ status: "Voided", voidReason: "Entered for the wrong vehicle" });
    expect(await check()).toMatchObject({ dueOdometer: 60_000, dueDate: "2027-03-16" });
    expect((await t.api.getVehicle(vehicleId)).odometer).toBe(50_000);
    expect((await t.client.getOk(`/api/vehicles/${vehicleId}/costs`)).total).toBe(1_200);
    expect(problem(await voidService(second.id), 409).detail).toBe("Service cannot move from Voided to Voided.");
    ok(await voidService(first.id));
    expect(await check()).toMatchObject({ dueOdometer: 60_000 });
  });

  it("need a reason to be voided", async () => {
    const { id } = await t.api.service(vehicleId, 50_000);
    expect(fieldErrors(problem(await voidService(id, " "), 400), "reason")).not.toEqual([]);
    problem(await voidService(99_999), 404);
  });

  it("are listed by vehicle, plan and date, the latest first", async () => {
    const other = await t.api.vehicle();
    const repair = await t.api.service(other.id, 50_010);
    const planned = await t.api.service(vehicleId, 50_010, { planIds: [planId] });
    t.goToDay(5);
    const later = await t.api.service(vehicleId, 50_200, { date: "2026-03-20" });
    const ids = async (query: string) => (await t.client.getOk(`/api/services?${query}`)).items.map((s: any) => s.id);
    expect(await ids("")).toEqual([later.id, planned.id, repair.id]);
    expect(await ids(`vehicleId=${vehicleId}`)).toEqual([later.id, planned.id]);
    expect(await ids(`planId=${planId}`)).toEqual([planned.id]);
    ok(await voidService(repair.id));
    expect(await ids("status=Voided")).toEqual([repair.id]);
    expect(await ids("from=2026-03-17")).toEqual([later.id]);
    expect(await ids(`to=${Today}&vehicleId=${other.id}`)).toEqual([repair.id]);
    expect(await t.client.getOk(`/api/services/${repair.id}`)).toMatchObject({ ...repair, status: "Voided", voidReason: "Entered for the wrong vehicle" });
  });
});
