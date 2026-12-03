import { z } from "zod";
import { addDays, dateOf, daysBetween, maxDate, minDate, type DateOnly } from "../../domain/common/dates.js";
import { round, sumBy } from "../../domain/common/numbers.js";
import { groundedDays } from "../../domain/vehicles/status-history.js";
import { CheckKinds, VehicleStatuses, type Check, type VehicleStatus } from "../../domain/vehicles/vehicle-status.js";
import type { Vehicle } from "../../domain/vehicles/vehicle.js";
import { pageOf, type Paged } from "../common/paging.js";
import { periodOf, periodQuery, type Period } from "../common/period.js";
import { pagingShape, parse, query } from "../common/validation.js";
import type { AppUnitOfWork } from "../repositories.js";
import { checksOf, updateStatus } from "./vehicle-checks.js";

const dueQuery = z.object({ days: query.integer(0, 365), kind: query.oneOf(CheckKinds), ...pagingShape });

interface VehicleRef {
  vehicleId: number;
  vehicleCode: string;
}

export interface StatusRunDto {
  date: DateOnly;
  vehicles: number;
  changes: (VehicleRef & { from: VehicleStatus; to: VehicleStatus })[];
}

export type DueDto = VehicleRef & Check;

export interface SummaryDto {
  vehicles: number;
  byStatus: Record<VehicleStatus, number>;
  grounded: (VehicleRef & { reasons: string[] })[];
}

interface Availability {
  days: number;
  groundedDays: number;
  /** Percentage of the days that a vehicle was not grounded. */
  available: number;
}

export interface AvailabilityDto extends Period, Availability {
  vehicles: (VehicleRef & Availability)[];
}

export class FleetService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  /** Brings the status of every vehicle in service up to date. Running it again changes nothing. */
  updateStatuses(actor: string): Promise<StatusRunDto> {
    return this.#uow.write(actor, (tx) => {
      const vehicles = tx.vehicles.active();
      const checks = checksOf(tx, vehicles);
      const changes = vehicles.flatMap((vehicle) => {
        const from = vehicle.state.status;
        updateStatus(tx, vehicle, checks.get(vehicle.id) ?? []);
        const to = vehicle.state.status;
        return from === to ? [] : [{ ...refTo(vehicle), from, to }];
      });
      return { date: dateOf(tx.now), vehicles: vehicles.length, changes };
    });
  }

  /** Services and documents that are overdue, within their warning, or expected within a number of days. */
  due(input: unknown): Paged<DueDto> {
    const { days = 30, kind, ...page } = parse(dueQuery, input);
    return this.#uow.read((tx) => {
      const vehicles = tx.vehicles.active();
      const checks = checksOf(tx, vehicles);
      const until = addDays(dateOf(tx.now), days);
      const due = vehicles.flatMap((vehicle) =>
        (checks.get(vehicle.id) ?? [])
          .filter((check) => check.state !== "Ok" || (check.expectedDate !== null && check.expectedDate <= until))
          .filter((check) => kind === undefined || check.kind === kind)
          .map((check) => ({ ...refTo(vehicle), ...check })),
      );
      due.sort((a, b) => order(a).localeCompare(order(b)));
      return pageOf(due, page);
    });
  }

  /** How many vehicles in service have each status, and why the grounded ones may not drive. */
  summary(): SummaryDto {
    return this.#uow.read((tx) => {
      const byStatus = Object.groupBy(tx.vehicles.active(), (vehicle) => vehicle.state.status);
      const grounded = byStatus.Grounded ?? [];
      const checks = checksOf(tx, grounded);
      const counts = VehicleStatuses.map((status) => [status, byStatus[status]?.length ?? 0] as const);
      return {
        vehicles: sumBy(counts, ([, count]) => count),
        byStatus: Object.fromEntries(counts) as Record<VehicleStatus, number>,
        grounded: grounded.map((vehicle) => {
          const reasons = (checks.get(vehicle.id) ?? []).filter((check) => check.isCritical && check.state === "Overdue");
          return { ...refTo(vehicle), reasons: reasons.map((check) => check.name) };
        }),
      };
    });
  }

  /** How many days of a period each vehicle in service could drive, the least available first. */
  availability(input: unknown): AvailabilityDto {
    const request = parse(periodQuery, input);
    return this.#uow.read((tx) => {
      const period = periodOf(request, tx.now);
      const end = minDate(period.to, dateOf(tx.now));
      const changes = tx.statusChanges.upTo(end);
      const vehicles = tx.vehicles.active().flatMap((vehicle) => {
        const start = maxDate(period.from, dateOf(vehicle.state.createdAt));
        const days = daysBetween(start, end) + 1;
        return days < 1 ? [] : [{ ...refTo(vehicle), ...availability(days, groundedDays(changes.get(vehicle.id) ?? [], start, end)) }];
      });
      vehicles.sort((a, b) => a.available - b.available);
      const total = availability(
        sumBy(vehicles, (v) => v.days),
        sumBy(vehicles, (v) => v.groundedDays),
      );
      return { ...period, ...total, vehicles };
    });
  }
}

function refTo(vehicle: Vehicle): VehicleRef {
  return { vehicleId: vehicle.id, vehicleCode: vehicle.code };
}

function availability(days: number, grounded: number): Availability {
  return { days, groundedDays: grounded, available: days === 0 ? 100 : round((100 * (days - grounded)) / days, 1) };
}

/** Overdue first, then by expected date. */
function order(due: DueDto): string {
  return `${due.state === "Overdue" ? 0 : 1} ${due.expectedDate ?? "9999"} ${due.vehicleCode}`;
}
