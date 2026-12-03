import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("maintenance plans", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it("are created with a warning by default and read back", async () => {
    const plan = await t.api.plan({ code: "minor" });
    expect(plan).toMatchObject({ code: "MINOR", intervalKm: 10_000, warnKm: 1_000, warnDays: 14, isCritical: false, isActive: true });
    expect(await t.client.getOk(`/api/plans/${plan.id}`)).toEqual(plan);
    problem(await t.client.post("/api/plans", { code: "MINOR", name: "Again", intervalKm: 5_000 }), 409);
  });

  it("need an interval", async () => {
    const body = problem(await t.client.post("/api/plans", { code: "NONE", name: "Nothing", intervalKm: null }), 422);
    expect(body.code).toBe("interval_required");
  });

  it.each([
    [{ name: "No code", intervalKm: 5_000 }, "code"],
    [{ code: "A B", name: "Spaced", intervalKm: 5_000 }, "code"],
    [{ code: "ZERO", name: "Zero", intervalKm: 0 }, "intervalKm"],
    [{ code: "LONG", name: "Long", intervalMonths: 121 }, "intervalMonths"],
    [{ code: "WARN", name: "Warning", intervalMonths: 12, warnDays: -1 }, "warnDays"],
  ])("refuse %o", async (request, field) => {
    expect(fieldErrors(problem(await t.client.post("/api/plans", request), 400), field)).not.toEqual([]);
  });

  it("apply a changed interval to their vehicles at the next update", async () => {
    const { vehicleId, planId } = await t.api.planned();
    const changed = { name: "Minor service", intervalKm: 500, warnKm: 100 };
    expect(ok(await t.client.put(`/api/plans/${planId}`, changed))).toMatchObject({ intervalKm: 500, intervalMonths: null });
    ok(await t.api.read(vehicleId, 50_450), 201);
    const { checks, status } = await t.api.getVehicle(vehicleId);
    expect([checks[2].dueOdometer, checks[2].state, status]).toEqual([50_500, "DueSoon", "DueSoon"]);
  });

  it("take no new vehicles while inactive and keep the ones they have", async () => {
    const { vehicleId, planId } = await t.api.planned();
    ok(await t.client.post(`/api/plans/${planId}/deactivate`));
    const other = await t.api.vehicle();
    expect(problem(await t.client.post(`/api/vehicles/${other.id}/plans`, { planId }), 422).code).toBe("maintenance_plan_inactive");
    expect((await t.api.getVehicle(vehicleId)).checks).toHaveLength(3);
    ok(await t.client.post(`/api/plans/${planId}/activate`));
    await t.api.follow(other.id, planId);
  });

  it("are listed by search and by whether they are active", async () => {
    const plan = await t.api.plan({ code: "TYRES-1", name: "Tyre rotation" });
    ok(await t.client.post(`/api/plans/${plan.id}/deactivate`));
    const codes = async (query: string) => (await t.client.getOk(`/api/plans?${query}`)).items.map((p: any) => p.code);
    expect(await codes("search=rotation")).toEqual(["TYRES-1"]);
    expect(await codes("search=tyres&isActive=true")).toEqual([]);
    expect(await codes("isActive=false")).toEqual(["TYRES-1"]);
  });
});
