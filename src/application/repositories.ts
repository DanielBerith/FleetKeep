import type { DateOnly } from "../domain/common/dates.js";
import { NotFoundError } from "../domain/common/errors.js";
import type { MaintenancePlan } from "../domain/plans/maintenance-plan.js";
import type { ServicePoint } from "../domain/plans/service-due.js";
import type { CostItem } from "../domain/services/cost-history.js";
import type { ServiceRecord, ServiceStatus } from "../domain/services/service-record.js";
import type { OdometerReading } from "../domain/vehicles/odometer.js";
import type { Renewal } from "../domain/vehicles/renewal.js";
import type { StatusChange, StatusChangeState } from "../domain/vehicles/status-history.js";
import type { VehicleStatus } from "../domain/vehicles/vehicle-status.js";
import type { Vehicle } from "../domain/vehicles/vehicle.js";
import type { AuditRepositories } from "./audit/audit-service.js";
import type { PageRequest, Paged } from "./common/paging.js";
import type { UnitOfWork } from "./common/ports.js";

export interface PlanFilter extends PageRequest {
  search?: string | undefined;
  isActive?: boolean | undefined;
}

export interface PlanRepository {
  get(id: number): MaintenancePlan | undefined;
  byIds(ids: readonly number[]): Map<number, MaintenancePlan>;
  codeTaken(code: string): boolean;
  list(filter: PlanFilter): Paged<MaintenancePlan>;
  add(plan: MaintenancePlan): MaintenancePlan;
}

export interface VehicleFilter extends PageRequest {
  search?: string | undefined;
  status?: VehicleStatus | undefined;
  planId?: number | undefined;
  isActive?: boolean | undefined;
}

export interface VehicleRepository {
  get(id: number): Vehicle | undefined;
  byIds(ids: readonly number[]): Map<number, Vehicle>;
  codeTaken(code: string): boolean;
  list(filter: VehicleFilter): Paged<Vehicle>;
  active(): Vehicle[];
  add(vehicle: Vehicle): Vehicle;
}

export interface ReadingRepository {
  get(id: number): OdometerReading | undefined;
  list(vehicleId: number, page: PageRequest): Paged<OdometerReading>;
  /** The highest reading up to and including a date. */
  upTo(vehicleId: number, date: DateOnly): OdometerReading | undefined;
  /** The first reading after a date. */
  after(vehicleId: number, date: DateOnly): OdometerReading | undefined;
  ofService(serviceId: number): OdometerReading | undefined;
  /** Readings since a date, oldest first, by vehicle. */
  since(date: DateOnly, vehicleIds: readonly number[]): Map<number, ServicePoint[]>;
  add(reading: OdometerReading): OdometerReading;
  remove(reading: OdometerReading): void;
}

export interface VehicleCost extends CostItem {
  vehicleId: number;
}

export interface RenewalRepository {
  list(vehicleId: number, page: PageRequest): Paged<Renewal>;
  costs(from: DateOnly, to: DateOnly, vehicleId?: number): VehicleCost[];
  add(renewal: Renewal): Renewal;
}

export interface StatusChangeRepository {
  list(vehicleId: number, page: PageRequest): Paged<StatusChange>;
  /** Changes up to and including a date, oldest first, by vehicle. */
  upTo(date: DateOnly): Map<number, StatusChangeState[]>;
  add(change: StatusChange): StatusChange;
}

export interface ServiceFilter extends PageRequest {
  vehicleId?: number | undefined;
  status?: ServiceStatus | undefined;
  planId?: number | undefined;
  from?: DateOnly | undefined;
  to?: DateOnly | undefined;
}

export interface ServiceRepository {
  get(id: number): ServiceRecord | undefined;
  list(filter: ServiceFilter): Paged<ServiceRecord>;
  /** The last service that completed a plan and was not voided. */
  latest(vehicleId: number, planId: number): ServiceRecord | undefined;
  /** Costs of the services that were not voided. */
  costs(from: DateOnly, to: DateOnly, vehicleId?: number): VehicleCost[];
  add(service: ServiceRecord): ServiceRecord;
}

export interface Repositories extends AuditRepositories {
  plans: PlanRepository;
  vehicles: VehicleRepository;
  readings: ReadingRepository;
  renewals: RenewalRepository;
  statusChanges: StatusChangeRepository;
  services: ServiceRepository;
}

export type AppUnitOfWork = UnitOfWork<Repositories>;

export function found<T>(value: T | undefined, entityName: string, key: number | string): T {
  if (value === undefined) {
    throw new NotFoundError(entityName, key);
  }
  return value;
}
