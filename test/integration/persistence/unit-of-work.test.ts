import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConflictError } from "../../../src/application/common/errors.js";
import { found, type Repositories } from "../../../src/application/repositories.js";
import { MaintenancePlan, type PlanDetails } from "../../../src/domain/plans/maintenance-plan.js";
import { Vehicle } from "../../../src/domain/vehicles/vehicle.js";
import { EventDispatcher } from "../../../src/infrastructure/events/event-dispatcher.js";
import { applyMigrations, openDatabase, type AppDatabase } from "../../../src/infrastructure/persistence/database.js";
import { createRepositories } from "../../../src/infrastructure/persistence/repositories.js";
import { SqliteUnitOfWork } from "../../../src/infrastructure/persistence/unit-of-work.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { EventRecorder } from "../support/client.js";
import { StartTime, Today } from "../support/harness.js";

const details: PlanDetails = { name: "Brakes", intervalKm: null, intervalMonths: 6, warnKm: 0, warnDays: 14, isCritical: true };

describe("the unit of work", () => {
  let database: AppDatabase;
  let uow: SqliteUnitOfWork<Repositories>;
  let recorder: EventRecorder;

  beforeEach(async () => {
    database = openDatabase(":memory:");
    applyMigrations(database);
    const events = new EventDispatcher();
    recorder = new EventRecorder();
    events.register("VehicleGrounded", recorder.handle);
    uow = new SqliteUnitOfWork<Repositories>(database, new ManualClock(StartTime), events, createRepositories);
    await uow.write("user1", (tx) => void tx.plans.add(MaintenancePlan.create("BRAKES", details, tx.now)));
  });

  afterEach(() => {
    database.close();
  });

  const audits = () => uow.read((tx) => tx.audit.list({}).totalCount);

  function grounded(now: Date): Vehicle {
    const documents = { description: "Van", licenceExpiry: "2026-03-01", roadworthyExpiry: "2027-01-01" };
    const vehicle = Vehicle.register("VAN-1", documents, { date: Today, odometer: 100 }, now);
    vehicle.refresh(vehicle.checks(new Map(), Today, null), now);
    return vehicle;
  }

  it("undoes everything and publishes nothing when the work fails", async () => {
    const work = uow.write("user1", (tx) => {
      tx.vehicles.add(grounded(tx.now));
      tx.save();
      throw new Error("Stopped halfway.");
    });
    await expect(work).rejects.toThrow("Stopped halfway.");
    expect(uow.read((tx) => tx.vehicles.active())).toEqual([]);
    expect([audits(), recorder.events]).toEqual([1, []]);
  });

  it("publishes events once the work is saved, with the new id", async () => {
    await uow.write("user1", (tx) => {
      tx.vehicles.add(grounded(tx.now));
      expect(recorder.events).toEqual([]);
    });
    expect(recorder.received("VehicleGrounded")).toMatchObject([{ vehicleId: 1, reasons: ["Licence"] }]);
  });

  it("refuses to save over a newer version", async () => {
    const work = uow.write("user1", (tx) => {
      const plan = found(tx.plans.get(1), "MaintenancePlan", 1);
      database.db.run(sql`update maintenance_plans set version = version + 1 where id = 1`);
      plan.update({ ...details, name: "Brake inspection" });
    });
    await expect(work).rejects.toThrow(ConflictError);
    expect(uow.read((tx) => tx.plans.get(1)?.state.name)).toBe("Brakes");
  });

  it("reports a duplicate key as a conflict", async () => {
    const work = uow.write("user1", (tx) => void tx.plans.add(MaintenancePlan.create("BRAKES", details, tx.now)));
    await expect(work).rejects.toThrow("A record with the same key already exists.");
  });

  it("writes nothing for a record that did not change", async () => {
    await uow.write("user1", (tx) => found(tx.plans.get(1), "MaintenancePlan", 1).update(details));
    expect([audits(), uow.read((tx) => tx.plans.get(1)?.version)]).toEqual([1, 1]);
  });

  it("gives one instance per record in a transaction", () => {
    uow.read((tx) => expect(tx.plans.get(1)).toBe(tx.plans.list({}).items[0]));
  });
});
