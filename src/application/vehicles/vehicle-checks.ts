import { addDays, dateOf } from "../../domain/common/dates.js";
import type { ServicePoint } from "../../domain/plans/service-due.js";
import { checkReading, dailyDistance, OdometerReading } from "../../domain/vehicles/odometer.js";
import { StatusChange } from "../../domain/vehicles/status-history.js";
import type { Check } from "../../domain/vehicles/vehicle-status.js";
import type { Vehicle } from "../../domain/vehicles/vehicle.js";
import type { Transaction } from "../common/ports.js";
import type { Repositories } from "../repositories.js";

export type Tx = Transaction<Repositories>;

const DistanceWindowDays = 90;

/** The checks of several vehicles, with expected dates based on the distance each drove in the last 90 days. */
export function checksOf(tx: Tx, vehicles: readonly Vehicle[]): Map<number, Check[]> {
  const today = dateOf(tx.now);
  const ids = vehicles.map((vehicle) => vehicle.id);
  const plans = tx.plans.byIds(vehicles.flatMap((vehicle) => vehicle.planIds));
  const readings = tx.readings.since(addDays(today, -DistanceWindowDays), ids);
  return new Map(vehicles.map((v) => [v.id, v.checks(plans, today, dailyDistance(readings.get(v.id) ?? []))]));
}

/** Brings a vehicle's status in line with its checks and keeps the change. Out of service it keeps its last status. */
export function updateStatus(tx: Tx, vehicle: Vehicle, checks: readonly Check[]): void {
  const { isActive, status: from } = vehicle.state;
  if (!isActive) {
    return;
  }
  vehicle.refresh(checks, tx.now);
  const to = vehicle.state.status;
  if (to !== from) {
    tx.statusChanges.add(StatusChange.record(vehicle.id, from, to, checks, tx.now));
  }
}

/** Checks a vehicle again after a change to it or its records. */
export function recheck(tx: Tx, vehicle: Vehicle): Check[] {
  tx.save();
  const checks = checksOf(tx, [vehicle]).get(vehicle.id) ?? [];
  updateStatus(tx, vehicle, checks);
  return checks;
}

export function addReading(tx: Tx, vehicle: Vehicle, at: ServicePoint, serviceId: number | null): void {
  const next = tx.readings.after(vehicle.id, at.date);
  checkReading(at, tx.readings.upTo(vehicle.id, at.date)?.state, next?.state);
  tx.readings.add(OdometerReading.record(vehicle.id, at, serviceId, tx.actor, tx.now));
  if (!next) {
    vehicle.setOdometer(at);
  }
}

export function removeReading(tx: Tx, vehicle: Vehicle, reading: OdometerReading): void {
  tx.readings.remove(reading);
  tx.save();
  vehicle.setOdometer(tx.readings.upTo(vehicle.id, dateOf(tx.now))?.state);
}
