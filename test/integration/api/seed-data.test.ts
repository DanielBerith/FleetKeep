import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedSampleData } from "../../../src/infrastructure/seeding/sample-data.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("the sample data", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp({ seed: true });
  });

  afterEach(async () => {
    await t.close();
  });

  const items = async (url: string): Promise<any[]> => (await t.client.getOk(url)).items;

  it("has a vehicle in every status and one out of service", async () => {
    const { byStatus } = await t.client.getOk("/api/summary");
    expect(Object.values<number>(byStatus).every((count) => count > 0), JSON.stringify(byStatus)).toBe(true);
    expect(await items("/api/vehicles?isActive=false")).toHaveLength(1);
  });

  it("has planned services, repairs, a voided service and a renewal", async () => {
    const services = await items("/api/services?pageSize=100");
    expect(services.some((s) => s.plans.length === 0)).toBe(true);
    expect(services.some((s) => s.plans.length > 1)).toBe(true);
    expect(services.filter((s) => s.voidReason !== null)).toHaveLength(1);
    const costs = await t.client.getOk("/api/costs");
    expect([costs.repairs > 0, costs.fees > 0]).toEqual([true, true]);
  });

  it("has documents and services that are due soon or overdue", async () => {
    const due = await items("/api/due");
    const found = new Set(due.map((d) => `${d.kind} ${d.state}`));
    expect([...found]).toEqual(expect.arrayContaining(["Licence DueSoon", "Roadworthy Overdue", "Service DueSoon", "Service Overdue"]));
  });

  it("is added only once", async () => {
    expect(await seedSampleData(t.app.servicesAt, t.clock)).toBe(false);
  });

  it.each(["2026-01-01T00:00:00Z", "2028-02-29T23:59:00Z", "2026-10-31T12:00:00Z", "2027-12-31T06:00:00Z"])("loads on %s", async (now) => {
    const other = await startApp({ seed: true, now });
    const { vehicles, byStatus } = await other.client.getOk("/api/summary");
    expect([vehicles, byStatus.Grounded > 0]).toEqual([6, true]);
    await other.close();
  });
});
