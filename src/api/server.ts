import { SystemActor } from "../application/common/ports.js";
import type { LicenceExpiring, ServiceDue, ServiceOverdue, VehicleGrounded } from "../domain/vehicles/vehicle.js";
import { DailyJob } from "../infrastructure/jobs/daily-job.js";
import { applyMigrations, openDatabase } from "../infrastructure/persistence/database.js";
import { seedSampleData } from "../infrastructure/seeding/sample-data.js";
import { SystemClock } from "../infrastructure/time/clocks.js";
import { buildApp } from "./app.js";
import { readBoolean, readInteger, readText, readTimeOfDay } from "./settings.js";

const env = process.env;
const port = readInteger(env, "PORT", 5093, 1, 65535);
const host = readText(env, "HOST", "127.0.0.1");
const databasePath = readText(env, "DATABASE_PATH", "fleetkeep.db");
const seed = readBoolean(env, "SEED_SAMPLE_DATA", true);
const jobEnabled = readBoolean(env, "DAILY_JOB_ENABLED", true);
const minuteOfDay = readTimeOfDay(env, "DAILY_JOB_TIME", "03:00");
const level = readText(env, "LOG_LEVEL", "info");

const database = openDatabase(databasePath);
applyMigrations(database);
const clock = new SystemClock();
const { server, services, events, servicesAt } = buildApp({ database, clock, logger: { level } });

if (seed) {
  const seeded = await seedSampleData(servicesAt, clock);
  server.log.info(seeded ? "Sample data added." : "Sample data already present.");
}

events.register<ServiceDue>("ServiceDue", (e) => server.log.info(`Vehicle ${e.vehicleCode} is due for service ${e.planId}.`));
events.register<ServiceOverdue>("ServiceOverdue", (e) => server.log.info(`Vehicle ${e.vehicleCode} is overdue for service ${e.planId}.`));
events.register<LicenceExpiring>("LicenceExpiring", (e) => server.log.info(`${e.document} of vehicle ${e.vehicleCode} expires on ${e.expiresOn}.`));
events.register<VehicleGrounded>("VehicleGrounded", (e) => server.log.info(`Vehicle ${e.vehicleCode} is grounded: ${e.reasons.join(", ")}.`));

if (jobEnabled) {
  const job = new DailyJob({
    name: "Vehicle status update",
    clock,
    minuteOfDay,
    work: async () => {
      const run = await services.fleet.updateStatuses(SystemActor);
      return `${run.vehicles} vehicles checked, ${run.changes.length} changed status`;
    },
    logger: { info: (message) => server.log.info(message), error: (message, error) => server.log.error({ err: error }, message) },
  });
  job.start();
  server.addHook("onClose", async () => job.stop());
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void server.close().then(() => process.exit(0));
  });
}

await server.listen({ port, host });
