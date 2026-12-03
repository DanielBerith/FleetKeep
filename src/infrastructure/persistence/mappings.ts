import { MaintenancePlan } from "../../domain/plans/maintenance-plan.js";
import type { DueState } from "../../domain/plans/service-due.js";
import { CompletedPlan, ServiceRecord, type ServiceStatus } from "../../domain/services/service-record.js";
import { OdometerReading } from "../../domain/vehicles/odometer.js";
import { Renewal } from "../../domain/vehicles/renewal.js";
import { StatusChange } from "../../domain/vehicles/status-history.js";
import type { DocumentKind, VehicleStatus } from "../../domain/vehicles/vehicle-status.js";
import { ServiceSchedule, Vehicle } from "../../domain/vehicles/vehicle.js";
import type { AggregateMapping, ChildMapping } from "./change-tracker.js";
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

export const planMapping: AggregateMapping<MaintenancePlan> = {
  entityType: "MaintenancePlan",
  table: maintenancePlans,
  row: (plan) => {
    const { id: _id, version: _version, ...s } = plan.state;
    return { ...s, createdAt: s.createdAt.toISOString() };
  },
};

export function restorePlan(row: typeof maintenancePlans.$inferSelect): MaintenancePlan {
  return MaintenancePlan.restore({ ...row, createdAt: new Date(row.createdAt) });
}

const scheduleMapping: ChildMapping<Vehicle> = {
  entityType: "ServiceSchedule",
  table: serviceSchedules,
  rows: (vehicle) => vehicle.schedules.map((schedule) => ({ entity: schedule, row: { vehicleId: vehicle.id, ...schedule.state } })),
};

export const vehicleMapping: AggregateMapping<Vehicle> = {
  entityType: "Vehicle",
  table: vehicles,
  row: (vehicle) => {
    const { id: _id, version: _version, ...s } = vehicle.state;
    return { ...s, createdAt: s.createdAt.toISOString() };
  },
  children: [scheduleMapping],
};

export function restoreVehicle(row: typeof vehicles.$inferSelect, schedules: readonly (typeof serviceSchedules.$inferSelect)[]): Vehicle {
  return Vehicle.restore(
    {
      ...row,
      status: row.status as VehicleStatus,
      licenceState: row.licenceState as DueState,
      roadworthyState: row.roadworthyState as DueState,
      createdAt: new Date(row.createdAt),
    },
    schedules.map(({ id, vehicleId: _vehicle, ...schedule }) => new ServiceSchedule(id, { ...schedule, state: schedule.state as DueState })),
  );
}

export const readingMapping: AggregateMapping<OdometerReading> = {
  entityType: "OdometerReading",
  table: odometerReadings,
  row: (reading) => {
    const { id: _id, version: _version, ...s } = reading.state;
    return { ...s, recordedAt: s.recordedAt.toISOString() };
  },
};

export function restoreReading(row: typeof odometerReadings.$inferSelect): OdometerReading {
  return OdometerReading.restore({ ...row, recordedAt: new Date(row.recordedAt) });
}

export const renewalMapping: AggregateMapping<Renewal> = {
  entityType: "Renewal",
  table: renewals,
  row: (renewal) => {
    const { id: _id, version: _version, ...s } = renewal.state;
    return s;
  },
};

export function restoreRenewal(row: typeof renewals.$inferSelect): Renewal {
  return Renewal.restore({ ...row, document: row.document as DocumentKind });
}

export const statusChangeMapping: AggregateMapping<StatusChange> = {
  entityType: "StatusChange",
  table: statusChanges,
  row: (change) => {
    const { id: _id, version: _version, ...s } = change.state;
    return { ...s, changedAt: s.changedAt.toISOString() };
  },
};

export function restoreStatusChange(row: typeof statusChanges.$inferSelect): StatusChange {
  return StatusChange.restore({
    ...row,
    from: row.from as VehicleStatus,
    to: row.to as VehicleStatus,
    changedAt: new Date(row.changedAt),
  });
}

const completedMapping: ChildMapping<ServiceRecord> = {
  entityType: "CompletedPlan",
  table: completedPlans,
  rows: (service) => service.plans.map((plan) => ({ entity: plan, row: { serviceId: service.id, planId: plan.planId } })),
};

export const serviceMapping: AggregateMapping<ServiceRecord> = {
  entityType: "ServiceRecord",
  table: serviceRecords,
  row: (service) => {
    const { id: _id, version: _version, ...s } = service.state;
    return { ...s, recordedAt: s.recordedAt.toISOString() };
  },
  children: [completedMapping],
};

export function restoreService(
  row: typeof serviceRecords.$inferSelect,
  plans: readonly (typeof completedPlans.$inferSelect)[],
): ServiceRecord {
  return ServiceRecord.restore(
    { ...row, status: row.status as ServiceStatus, recordedAt: new Date(row.recordedAt) },
    plans.map(({ id, planId }) => new CompletedPlan(id, planId)),
  );
}
