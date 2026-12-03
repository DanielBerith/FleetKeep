import { and, asc, desc, eq, exists, gt, gte, inArray, lt, lte, or, sql, type SQL } from "drizzle-orm";
import { paged, pageWindow, type PageRequest, type Paged } from "../../application/common/paging.js";
import type {
  PlanFilter,
  PlanRepository,
  ReadingRepository,
  RenewalRepository,
  Repositories,
  ServiceFilter,
  ServiceRepository,
  StatusChangeRepository,
  VehicleCost,
  VehicleFilter,
  VehicleRepository,
} from "../../application/repositories.js";
import { addDays, atTime, type DateOnly } from "../../domain/common/dates.js";
import type { AggregateRoot } from "../../domain/common/entity.js";
import type { MaintenancePlan } from "../../domain/plans/maintenance-plan.js";
import type { ServicePoint } from "../../domain/plans/service-due.js";
import type { ServiceRecord } from "../../domain/services/service-record.js";
import type { OdometerReading } from "../../domain/vehicles/odometer.js";
import type { Renewal } from "../../domain/vehicles/renewal.js";
import type { StatusChange, StatusChangeState } from "../../domain/vehicles/status-history.js";
import type { Vehicle } from "../../domain/vehicles/vehicle.js";
import { SqliteAuditRepository } from "./audit-repository.js";
import {
  planMapping,
  readingMapping,
  renewalMapping,
  restorePlan,
  restoreReading,
  restoreRenewal,
  restoreService,
  restoreStatusChange,
  restoreVehicle,
  serviceMapping,
  statusChangeMapping,
  vehicleMapping,
} from "./mappings.js";
import { allOf, contains, countRows, groupBy, Repository } from "./repository.js";
import {
  completedPlans,
  maintenancePlans,
  odometerReadings,
  renewals,
  serviceRecords,
  serviceSchedules,
  statusChanges,
  vehicles,
} from "./schema.js";
import type { RepositoryContext } from "./unit-of-work.js";

function byId<A extends AggregateRoot>(aggregates: readonly A[]): Map<number, A> {
  return new Map(aggregates.map((a) => [a.id, a]));
}

export class SqlitePlanRepository extends Repository<MaintenancePlan> implements PlanRepository {
  protected readonly mapping = planMapping;

  get(id: number): MaintenancePlan | undefined {
    return this.byIds([id]).get(id);
  }

  byIds(ids: readonly number[]): Map<number, MaintenancePlan> {
    return byId(this.#restore(this.db.select().from(maintenancePlans).where(inArray(maintenancePlans.id, [...new Set(ids)])).all()));
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, maintenancePlans, eq(maintenancePlans.code, code)) > 0;
  }

  list(filter: PlanFilter): Paged<MaintenancePlan> {
    const p = maintenancePlans;
    const condition = allOf([
      filter.search ? or(contains(p.code, filter.search), contains(p.name, filter.search)) : undefined,
      filter.isActive === undefined ? undefined : eq(p.isActive, filter.isActive),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(p).where(condition).orderBy(asc(p.code)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, p, condition));
  }

  #restore(rows: readonly (typeof maintenancePlans.$inferSelect)[]): MaintenancePlan[] {
    return rows.map((row) => this.loaded(row.id, () => restorePlan(row)));
  }
}

export class SqliteVehicleRepository extends Repository<Vehicle> implements VehicleRepository {
  protected readonly mapping = vehicleMapping;

  get(id: number): Vehicle | undefined {
    return this.byIds([id]).get(id);
  }

  byIds(ids: readonly number[]): Map<number, Vehicle> {
    return byId(this.#restore(this.db.select().from(vehicles).where(inArray(vehicles.id, [...new Set(ids)])).all()));
  }

  active(): Vehicle[] {
    return this.#restore(this.db.select().from(vehicles).where(eq(vehicles.isActive, true)).orderBy(asc(vehicles.code)).all());
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, vehicles, eq(vehicles.code, code)) > 0;
  }

  list(filter: VehicleFilter): Paged<Vehicle> {
    const v = vehicles;
    const condition = allOf([
      filter.search ? or(contains(v.code, filter.search), contains(v.description, filter.search)) : undefined,
      filter.status === undefined ? undefined : eq(v.status, filter.status),
      filter.isActive === undefined ? undefined : eq(v.isActive, filter.isActive),
      filter.planId === undefined ? undefined : this.#follows(filter.planId),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(v).where(condition).orderBy(asc(v.code)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, v, condition));
  }

  #follows(planId: number): SQL {
    return exists(
      this.db
        .select({ one: sql`1` })
        .from(serviceSchedules)
        .where(and(eq(serviceSchedules.vehicleId, vehicles.id), eq(serviceSchedules.planId, planId))),
    );
  }

  #restore(rows: readonly (typeof vehicles.$inferSelect)[]): Vehicle[] {
    const s = serviceSchedules;
    const ids = rows.map((row) => row.id);
    const schedules = groupBy(this.db.select().from(s).where(inArray(s.vehicleId, ids)).orderBy(asc(s.id)).all(), (row) => row.vehicleId);
    return rows.map((row) => this.loaded(row.id, () => restoreVehicle(row, schedules.get(row.id) ?? [])));
  }
}

export class SqliteReadingRepository extends Repository<OdometerReading> implements ReadingRepository {
  protected readonly mapping = readingMapping;
  readonly #newestFirst = [desc(odometerReadings.date), desc(odometerReadings.odometer), desc(odometerReadings.id)];
  readonly #oldestFirst = [asc(odometerReadings.date), asc(odometerReadings.odometer), asc(odometerReadings.id)];

  get(id: number): OdometerReading | undefined {
    return this.#first(eq(odometerReadings.id, id), this.#newestFirst);
  }

  upTo(vehicleId: number, date: DateOnly): OdometerReading | undefined {
    return this.#first(and(eq(odometerReadings.vehicleId, vehicleId), lte(odometerReadings.date, date)), this.#newestFirst);
  }

  after(vehicleId: number, date: DateOnly): OdometerReading | undefined {
    return this.#first(and(eq(odometerReadings.vehicleId, vehicleId), gt(odometerReadings.date, date)), this.#oldestFirst);
  }

  ofService(serviceId: number): OdometerReading | undefined {
    return this.#first(eq(odometerReadings.serviceId, serviceId), this.#newestFirst);
  }

  since(date: DateOnly, vehicleIds: readonly number[]): Map<number, ServicePoint[]> {
    const r = odometerReadings;
    const rows = this.db
      .select({ vehicleId: r.vehicleId, date: r.date, odometer: r.odometer })
      .from(r)
      .where(and(gte(r.date, date), inArray(r.vehicleId, [...vehicleIds])))
      .orderBy(...this.#oldestFirst)
      .all();
    return groupBy(rows, (row) => row.vehicleId);
  }

  list(vehicleId: number, request: PageRequest): Paged<OdometerReading> {
    const condition = eq(odometerReadings.vehicleId, vehicleId);
    const { page, size, offset } = pageWindow(request);
    const rows = this.db
      .select()
      .from(odometerReadings)
      .where(condition)
      .orderBy(...this.#newestFirst)
      .limit(size)
      .offset(offset)
      .all();
    return paged(this.#restore(rows), page, size, countRows(this.db, odometerReadings, condition));
  }

  #first(condition: SQL | undefined, order: readonly SQL[]): OdometerReading | undefined {
    const rows = this.db
      .select()
      .from(odometerReadings)
      .where(condition)
      .orderBy(...order)
      .limit(1)
      .all();
    return this.#restore(rows)[0];
  }

  #restore(rows: readonly (typeof odometerReadings.$inferSelect)[]): OdometerReading[] {
    return rows.map((row) => this.loaded(row.id, () => restoreReading(row)));
  }
}

export class SqliteRenewalRepository extends Repository<Renewal> implements RenewalRepository {
  protected readonly mapping = renewalMapping;

  list(vehicleId: number, request: PageRequest): Paged<Renewal> {
    const r = renewals;
    const condition = eq(r.vehicleId, vehicleId);
    const { page, size, offset } = pageWindow(request);
    const rows = this.db.select().from(r).where(condition).orderBy(desc(r.date), desc(r.id)).limit(size).offset(offset).all();
    const items = rows.map((row) => this.loaded(row.id, () => restoreRenewal(row)));
    return paged(items, page, size, countRows(this.db, r, condition));
  }

  costs(from: DateOnly, to: DateOnly, vehicleId?: number): VehicleCost[] {
    const r = renewals;
    const rows = this.db
      .select({ vehicleId: r.vehicleId, date: r.date, fees: r.fee })
      .from(r)
      .where(allOf([gte(r.date, from), lte(r.date, to), vehicleId === undefined ? undefined : eq(r.vehicleId, vehicleId)]))
      .all();
    return rows.map((row) => ({ ...row, kind: "Renewal", labour: 0, parts: 0 }));
  }
}

export class SqliteStatusChangeRepository extends Repository<StatusChange> implements StatusChangeRepository {
  protected readonly mapping = statusChangeMapping;

  list(vehicleId: number, request: PageRequest): Paged<StatusChange> {
    const c = statusChanges;
    const condition = eq(c.vehicleId, vehicleId);
    const { page, size, offset } = pageWindow(request);
    const rows = this.db.select().from(c).where(condition).orderBy(desc(c.id)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, c, condition));
  }

  upTo(date: DateOnly): Map<number, StatusChangeState[]> {
    const c = statusChanges;
    const end = atTime(addDays(date, 1), 0).toISOString();
    const changes = this.#restore(this.db.select().from(c).where(lt(c.changedAt, end)).orderBy(asc(c.id)).all());
    return groupBy(
      changes.map((change) => change.state),
      (change) => change.vehicleId,
    );
  }

  #restore(rows: readonly (typeof statusChanges.$inferSelect)[]): StatusChange[] {
    return rows.map((row) => this.loaded(row.id, () => restoreStatusChange(row)));
  }
}

export class SqliteServiceRepository extends Repository<ServiceRecord> implements ServiceRepository {
  protected readonly mapping = serviceMapping;

  get(id: number): ServiceRecord | undefined {
    return this.#restore(this.db.select().from(serviceRecords).where(eq(serviceRecords.id, id)).all())[0];
  }

  list(filter: ServiceFilter): Paged<ServiceRecord> {
    const s = serviceRecords;
    const condition = allOf([
      filter.vehicleId === undefined ? undefined : eq(s.vehicleId, filter.vehicleId),
      filter.status === undefined ? undefined : eq(s.status, filter.status),
      filter.planId === undefined ? undefined : this.#completed(eq(completedPlans.planId, filter.planId)),
      filter.from === undefined ? undefined : gte(s.date, filter.from),
      filter.to === undefined ? undefined : lte(s.date, filter.to),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(s).where(condition).orderBy(desc(s.date), desc(s.id)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, s, condition));
  }

  latest(vehicleId: number, planId: number): ServiceRecord | undefined {
    const s = serviceRecords;
    const condition = and(eq(s.vehicleId, vehicleId), eq(s.status, "Recorded"), this.#completed(eq(completedPlans.planId, planId)));
    return this.#restore(this.db.select().from(s).where(condition).orderBy(desc(s.date), desc(s.odometer)).limit(1).all())[0];
  }

  costs(from: DateOnly, to: DateOnly, vehicleId?: number): VehicleCost[] {
    const s = serviceRecords;
    const ofVehicle = vehicleId === undefined ? undefined : eq(s.vehicleId, vehicleId);
    const rows = this.db
      .select({ vehicleId: s.vehicleId, date: s.date, labour: s.labour, parts: s.parts, planned: sql<number>`${this.#completed()}` })
      .from(s)
      .where(allOf([gte(s.date, from), lte(s.date, to), eq(s.status, "Recorded"), ofVehicle]))
      .orderBy(asc(s.date), asc(s.id))
      .all();
    return rows.map(({ planned, ...row }) => ({ ...row, kind: planned ? "PlannedService" : "Repair", fees: 0 }));
  }

  #completed(condition?: SQL): SQL {
    return exists(
      this.db
        .select({ one: sql`1` })
        .from(completedPlans)
        .where(and(eq(completedPlans.serviceId, serviceRecords.id), condition)),
    );
  }

  #restore(rows: readonly (typeof serviceRecords.$inferSelect)[]): ServiceRecord[] {
    const c = completedPlans;
    const ids = rows.map((row) => row.id);
    const plans = groupBy(this.db.select().from(c).where(inArray(c.serviceId, ids)).orderBy(asc(c.id)).all(), (row) => row.serviceId);
    return rows.map((row) => this.loaded(row.id, () => restoreService(row, plans.get(row.id) ?? [])));
  }
}

export function createRepositories(context: RepositoryContext): Repositories {
  return {
    plans: new SqlitePlanRepository(context),
    vehicles: new SqliteVehicleRepository(context),
    readings: new SqliteReadingRepository(context),
    renewals: new SqliteRenewalRepository(context),
    statusChanges: new SqliteStatusChangeRepository(context),
    services: new SqliteServiceRepository(context),
    audit: new SqliteAuditRepository(context.db),
  };
}
