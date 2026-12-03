import { buildApp, type App } from "../../../src/api/app.js";
import { addDays } from "../../../src/domain/common/dates.js";
import { applyMigrations, openDatabase } from "../../../src/infrastructure/persistence/database.js";
import { seedSampleData } from "../../../src/infrastructure/seeding/sample-data.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { created, EventRecorder, ok, TestClient, uniqueCode, type ApiResponse } from "./client.js";

/** Monday 16 March 2026, 09:00 UTC. */
export const StartTime = new Date("2026-03-16T09:00:00Z");
export const Today = "2026-03-16";
export const EventTypes = ["ServiceDue", "ServiceOverdue", "LicenceExpiring", "VehicleGrounded"] as const;

export interface TestApp {
  app: App;
  clock: ManualClock;
  client: TestClient;
  api: FleetApi;
  events: EventRecorder;
  /** Moves to the morning <days> days after the start. */
  goToDay(days: number): void;
  close(): Promise<void>;
}

/** The API on an in-memory database of its own, with a clock that moves only when told to. */
export async function startApp(options: { seed?: boolean; now?: string } = {}): Promise<TestApp> {
  const database = openDatabase(":memory:");
  applyMigrations(database);
  const clock = new ManualClock(options.now ? new Date(options.now) : StartTime);
  const app = buildApp({ database, clock });
  if (options.seed) {
    await seedSampleData(app.servicesAt, clock);
  }
  const events = new EventRecorder();
  for (const type of EventTypes) {
    app.events.register(type, events.handle);
  }
  await app.server.ready();
  const client = new TestClient(app.server);
  const goToDay = (days: number) => clock.set(new Date(`${addDays(Today, days)}T09:00:00Z`));
  return { app, clock, client, api: new FleetApi(client), events, goToDay, close: () => app.server.close() };
}

/** Shortcuts for registering vehicles and servicing them over HTTP. */
export class FleetApi {
  readonly client: TestClient;

  constructor(client: TestClient) {
    this.client = client;
  }

  as(actor: string): FleetApi {
    return new FleetApi(this.client.as(actor));
  }

  /** Every 10,000 km or 12 months, with a warning 1,000 km or 14 days before. */
  async plan(overrides: Record<string, unknown> = {}): Promise<any> {
    const details = { code: uniqueCode("P-"), name: "Minor service", intervalKm: 10_000, intervalMonths: 12 };
    return created(await this.client.post("/api/plans", { ...details, ...overrides }));
  }

  postVehicle(overrides: Record<string, unknown> = {}): Promise<ApiResponse> {
    const documents = { licenceExpiry: "2027-12-31", roadworthyExpiry: "2027-12-31" };
    return this.client.post("/api/vehicles", {
      code: uniqueCode("V-"),
      description: "Delivery van",
      odometer: 50_000,
      ...documents,
      ...overrides,
    });
  }

  async vehicle(overrides: Record<string, unknown> = {}): Promise<any> {
    return created(await this.postVehicle(overrides));
  }

  async follow(vehicleId: number, planId: number, last: Record<string, unknown> = {}): Promise<any> {
    return created(await this.client.post(`/api/vehicles/${vehicleId}/plans`, { planId, ...last }));
  }

  /** A vehicle at 50,000 km that had the service of a new plan today. */
  async planned(plan: Record<string, unknown> = {}, vehicle: Record<string, unknown> = {}): Promise<{ vehicleId: number; planId: number }> {
    const [{ id: planId }, { id: vehicleId }] = [await this.plan(plan), await this.vehicle(vehicle)];
    await this.follow(vehicleId, planId);
    return { vehicleId, planId };
  }

  read(vehicleId: number, odometer: number, date?: string): Promise<ApiResponse> {
    return this.client.post(`/api/vehicles/${vehicleId}/readings`, { odometer, date });
  }

  postService(vehicleId: number, odometer: number, overrides: Record<string, unknown> = {}): Promise<ApiResponse> {
    const work = { date: Today, description: "Oil and filters", labour: 800, parts: 400 };
    return this.client.post(`/api/vehicles/${vehicleId}/services`, { odometer, ...work, ...overrides });
  }

  async service(vehicleId: number, odometer: number, overrides: Record<string, unknown> = {}): Promise<any> {
    return created(await this.postService(vehicleId, odometer, overrides));
  }

  async updateStatuses(): Promise<any> {
    return ok(await this.client.post("/api/status-updates"));
  }

  getVehicle(id: number): Promise<any> {
    return this.client.getOk(`/api/vehicles/${id}`);
  }
}
