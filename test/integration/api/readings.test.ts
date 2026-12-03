import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("odometer readings", () => {
  let t: TestApp;
  let id: number;

  beforeEach(async () => {
    t = await startApp();
    ({ id } = await t.api.vehicle());
    t.goToDay(10);
  });

  afterEach(async () => {
    await t.close();
  });

  const list = async () => (await t.client.getOk(`/api/vehicles/${id}/readings`)).items.map((r: any) => [r.date, r.odometer]);
  const readingId = async (index: number) => (await t.client.getOk(`/api/vehicles/${id}/readings`)).items[index].id;

  it("move the odometer of the vehicle", async () => {
    expect(ok(await t.api.read(id, 50_700), 201)).toMatchObject({ odometer: 50_700, readOn: "2026-03-26" });
  });

  it("can't go backwards", async () => {
    ok(await t.api.read(id, 50_700), 201);
    const body = problem(await t.api.read(id, 50_699), 422);
    expect(body).toMatchObject({ code: "odometer_backwards", detail: "The odometer was at 50,700 km on 2026-03-26; 50,699 km on 2026-03-26 is less." });
    expect((await t.api.getVehicle(id)).odometer).toBe(50_700);
  });

  it("can be entered late, as long as they fit between the others", async () => {
    ok(await t.api.read(id, 50_700), 201);
    expect(ok(await t.api.read(id, 50_300, "2026-03-20"), 201).odometer).toBe(50_700);
    expect(problem(await t.api.read(id, 50_701, "2026-03-22"), 422).code).toBe("odometer_backwards");
    expect(problem(await t.api.read(id, 50_299, "2026-03-22"), 422).code).toBe("odometer_backwards");
    expect(await list()).toEqual([
      ["2026-03-26", 50_700],
      ["2026-03-20", 50_300],
      ["2026-03-16", 50_000],
    ]);
  });

  it("can't be from the future", async () => {
    expect(problem(await t.api.read(id, 50_700, "2026-03-27"), 422).code).toBe("date_in_future");
  });

  it("can be taken back, which brings the odometer and the status back", async () => {
    const plan = await t.api.plan();
    await t.api.follow(id, plan.id);
    expect(ok(await t.api.read(id, 550_700), 201)).toMatchObject({ odometer: 550_700, status: "Overdue" });
    expect(ok(await t.client.delete(`/api/vehicles/${id}/readings/${await readingId(0)}`))).toMatchObject({
      odometer: 50_000,
      readOn: "2026-03-16",
      status: "Roadworthy",
    });
    expect(ok(await t.api.read(id, 50_700), 201).odometer).toBe(50_700);
  });

  it("keep at least one, and the ones of other vehicles", async () => {
    const only = await readingId(0);
    expect(problem(await t.client.delete(`/api/vehicles/${id}/readings/${only}`), 422).code).toBe("reading_required");
    expect(await list()).toHaveLength(1);
    const other = await t.api.vehicle();
    problem(await t.client.delete(`/api/vehicles/${other.id}/readings/${only}`), 404);
    problem(await t.client.delete(`/api/vehicles/${id}/readings/99999`), 404);
  });

  it("of a service go only with that service", async () => {
    await t.api.service(id, 50_400, { date: "2026-03-26" });
    expect(problem(await t.client.delete(`/api/vehicles/${id}/readings/${await readingId(0)}`), 422).code).toBe("reading_of_service");
  });
});
