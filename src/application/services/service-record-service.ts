import { z } from "zod";
import { addDays } from "../../domain/common/dates.js";
import { costHistory, totalCosts, type CostHistory, type CostTotals } from "../../domain/services/cost-history.js";
import { ServiceRecord, ServiceStatuses, type ServiceState } from "../../domain/services/service-record.js";
import { Vehicle } from "../../domain/vehicles/vehicle.js";
import { mapPage, type Paged } from "../common/paging.js";
import { periodOf, periodQuery, type Period } from "../common/period.js";
import { checkDateRange, date, idList, integer, number, object, optionalText, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork, type VehicleCost } from "../repositories.js";
import { addReading, recheck, removeReading, type Tx } from "../vehicles/vehicle-checks.js";

const cost = () => number({ min: 0, minInclusive: true, max: ServiceRecord.MaxCost, decimals: 2 }).default(0);

const recordRequest = object({
  date: date(),
  odometer: integer(0, Vehicle.MaxOdometer),
  description: text(ServiceRecord.DescriptionMaxLength),
  workshop: optionalText(ServiceRecord.WorkshopMaxLength),
  labour: cost(),
  parts: cost(),
  planIds: idList(20).default([]),
});

const voidRequest = object({ reason: text(ServiceRecord.ReasonMaxLength) });

const serviceQuery = z
  .object({
    vehicleId: query.id(),
    planId: query.id(),
    status: query.oneOf(ServiceStatuses),
    from: query.date(),
    to: query.date(),
    ...pagingShape,
  })
  .superRefine((value, ctx) => checkDateRange(value.from, value.to, ctx, "to", "from"));

export interface ServiceDto extends Omit<ServiceState, "version"> {
  vehicleCode: string;
  cost: number;
  plans: { planId: number; planCode: string }[];
}

export interface VehicleCostsDto extends Period, CostHistory {
  vehicleId: number;
}

export interface FleetCostsDto extends Period, CostTotals {
  vehicles: (CostTotals & { vehicleId: number; vehicleCode: string })[];
}

export class ServiceRecordService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<ServiceDto> {
    const filter = parse(serviceQuery, input);
    return this.#uow.read((tx) => mapPage(tx.services.list(filter), (service) => serviceDto(tx, service)));
  }

  get(id: number): ServiceDto {
    return this.#uow.read((tx) => serviceDto(tx, found(tx.services.get(id), "ServiceRecord", id)));
  }

  /** Records work on a vehicle with its odometer reading, and resets the schedule of the plans it completed. */
  record(actor: string, vehicleId: number, input: unknown): Promise<ServiceDto> {
    const request = parse(recordRequest, input);
    return this.#uow.write(actor, (tx) => {
      const vehicle = found(tx.vehicles.get(vehicleId), "Vehicle", vehicleId);
      vehicle.ensureActive();
      vehicle.serviced(request.planIds, request);
      const service = tx.services.add(ServiceRecord.record(vehicleId, request, request.planIds, tx.actor, tx.now));
      tx.save();
      addReading(tx, vehicle, request, service.id);
      recheck(tx, vehicle);
      return serviceDto(tx, service);
    });
  }

  /** Takes back a service recorded by mistake, with its odometer reading, its costs and its effect on the schedule. */
  void(actor: string, id: number, input: unknown): Promise<ServiceDto> {
    const { reason } = parse(voidRequest, input);
    return this.#uow.write(actor, (tx) => {
      const service = found(tx.services.get(id), "ServiceRecord", id);
      const vehicle = found(tx.vehicles.get(service.state.vehicleId), "Vehicle", service.state.vehicleId);
      service.void(reason);
      removeReading(tx, vehicle, found(tx.readings.ofService(id), "OdometerReading", id));
      for (const { planId } of service.plans) {
        vehicle.rewind(planId, tx.services.latest(vehicle.id, planId)?.state);
      }
      recheck(tx, vehicle);
      return serviceDto(tx, service);
    });
  }

  /** What one vehicle cost per month, by default over the last year. */
  vehicleCosts(vehicleId: number, input: unknown): VehicleCostsDto {
    const request = parse(periodQuery, input);
    return this.#uow.read((tx) => {
      found(tx.vehicles.get(vehicleId), "Vehicle", vehicleId);
      const period = periodOf(request, tx.now);
      const before = addDays(period.from, -1);
      const start = tx.readings.upTo(vehicleId, before) ?? tx.readings.after(vehicleId, before);
      const end = tx.readings.upTo(vehicleId, period.to);
      const distance = start && end ? Math.max(0, end.state.odometer - start.state.odometer) : 0;
      return { vehicleId, ...period, ...costHistory(costsIn(tx, period, vehicleId), period.from, period.to, distance) };
    });
  }

  /** What every vehicle cost in a period, the most expensive first. */
  fleetCosts(input: unknown): FleetCostsDto {
    const request = parse(periodQuery, input);
    return this.#uow.read((tx) => {
      const period = periodOf(request, tx.now);
      const costs = costsIn(tx, period);
      const byVehicle = Map.groupBy(costs, (cost) => cost.vehicleId);
      const codes = tx.vehicles.byIds([...byVehicle.keys()]);
      const vehicles = [...byVehicle].map(([vehicleId, ofVehicle]) => ({
        vehicleId,
        vehicleCode: codes.get(vehicleId)?.code ?? "",
        ...totalCosts(ofVehicle),
      }));
      vehicles.sort((a, b) => b.total - a.total);
      return { ...period, ...totalCosts(costs), vehicles };
    });
  }
}

function costsIn(tx: Tx, { from, to }: Period, vehicleId?: number): VehicleCost[] {
  return [...tx.services.costs(from, to, vehicleId), ...tx.renewals.costs(from, to, vehicleId)];
}

function serviceDto(tx: Tx, service: ServiceRecord): ServiceDto {
  const { version: _version, ...state } = service.state;
  const plans = tx.plans.byIds(service.plans.map((p) => p.planId));
  return {
    ...state,
    id: service.id,
    vehicleCode: tx.vehicles.get(state.vehicleId)?.code ?? "",
    cost: service.cost,
    plans: service.plans.map(({ planId }) => ({ planId, planCode: plans.get(planId)?.code ?? "" })),
  };
}
