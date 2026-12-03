import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fieldErrors, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("problem responses", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it.each([
    "/api/plans/99999",
    "/api/vehicles/99999",
    "/api/vehicles/99999/readings",
    "/api/vehicles/99999/renewals",
    "/api/vehicles/99999/status-history",
    "/api/vehicles/99999/costs",
    "/api/services/99999",
    "/api/services/abc",
  ])("say %s was not found", async (url) => {
    expect(problem(await t.client.get(url), 404).detail).toMatch(/was not found\.$/);
  });

  it("say no endpoint answers an unknown route", async () => {
    expect(problem(await t.client.get("/api/nothing-here"), 404).detail).toBe("No endpoint answers GET /api/nothing-here.");
  });

  it.each([
    ["/api/plans", '{"code":'],
    ["/api/vehicles", "[1,2]"],
  ])("call an unreadable body sent to %s a bad request", async (url, payload) => {
    problem(await t.client.raw("POST", url, payload), 400);
  });

  it("refuse a body that is not JSON", async () => {
    problem(await t.client.raw("POST", "/api/plans", "code=A", "application/x-www-form-urlencoded"), 415);
  });

  it.each([
    ["/api/plans?isActive=maybe", "isActive"],
    ["/api/vehicles?status=Broken", "status"],
    ["/api/vehicles?planId=0", "planId"],
    ["/api/vehicles?pageSize=101", "pageSize"],
    ["/api/services?from=2026-03-02&to=2026-03-01", "to"],
    ["/api/services?from=12", "from"],
    ["/api/due?days=366", "days"],
    ["/api/due?kind=Tyres", "kind"],
    ["/api/costs?from=2026-03-02&to=2026-03-01", "to"],
    ["/api/availability?to=2026-02-30", "to"],
    ["/api/audit?action=Moved", "action"],
  ])("name the field of a wrong filter in %s", async (url, field) => {
    expect(fieldErrors(problem(await t.client.get(url), 400), field)).not.toEqual([]);
  });

  it("give a code and a message for a broken rule", async () => {
    const { id } = await t.api.vehicle();
    expect(problem(await t.api.read(id, 50_100, "2026-04-01"), 422)).toMatchObject({
      status: 422,
      title: "A business rule was broken.",
      code: "date_in_future",
      detail: "A reading on 2026-04-01 is still to come.",
    });
  });
});
