import { z } from "zod";
import { dateOf, type DateOnly } from "../../domain/common/dates.js";
import { BusinessRuleError } from "../../domain/common/errors.js";
import { OdometerReading, type ReadingState } from "../../domain/vehicles/odometer.js";
import { Renewal, type RenewalState } from "../../domain/vehicles/renewal.js";
import type { StatusChangeState } from "../../domain/vehicles/status-history.js";
import { DocumentKinds, VehicleStatuses, type Check } from "../../domain/vehicles/vehicle-status.js";
import { Vehicle, type VehicleState } from "../../domain/vehicles/vehicle.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import {
  code,
  date,
  id,
  integer,
  number,
  object,
  oneOf,
  optionalDate,
  optionalText,
  pagingShape,
  parse,
  query,
  text,
} from "../common/validation.js";
import { found, type AppUnitOfWork } from "../repositories.js";
import { addReading, checksOf, recheck, removeReading, type Tx } from "./vehicle-checks.js";

const odometer = () => integer(0, Vehicle.MaxOdometer);

const details = { description: text(Vehicle.DescriptionMaxLength), licenceExpiry: date(), roadworthyExpiry: date() };

const registerRequest = object({ code: code(Vehicle.CodeMaxLength), ...details, odometer: odometer() });

const updateRequest = object(details);

const readingRequest = object({ odometer: odometer(), date: optionalDate() });

const followRequest = object({ planId: id(), lastServiceOn: optionalDate(), lastServiceOdometer: odometer().nullish() });

const renewalRequest = object({
  document: oneOf(DocumentKinds),
  expiresOn: date(),
  reference: optionalText(Renewal.ReferenceMaxLength),
  fee: number({ min: 0, minInclusive: true, max: Renewal.MaxFee, decimals: 2 }).default(0),
});

const vehicleQuery = z.object({
  search: query.text(),
  status: query.oneOf(VehicleStatuses),
  planId: query.id(),
  isActive: query.boolean(),
  ...pagingShape,
});

const pageQuery = z.object(pagingShape);

export type VehicleDto = Omit<VehicleState, "version" | "licenceState" | "roadworthyState">;

export interface VehicleDetailsDto extends VehicleDto {
  checks: Check[];
}

export type ReadingDto = Omit<ReadingState, "version" | "vehicleId">;
export type RenewalDto = Omit<RenewalState, "version" | "vehicleId">;
export type StatusChangeDto = Omit<StatusChangeState, "version" | "vehicleId">;

export class VehicleService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<VehicleDto> {
    const filter = parse(vehicleQuery, input);
    return this.#uow.read((tx) => mapPage(tx.vehicles.list(filter), vehicleDto));
  }

  get(id: number): VehicleDetailsDto {
    return this.#uow.read((tx) => {
      const vehicle = found(tx.vehicles.get(id), "Vehicle", id);
      return { ...vehicleDto(vehicle), checks: checksOf(tx, [vehicle]).get(id) ?? [] };
    });
  }

  register(actor: string, input: unknown): Promise<VehicleDetailsDto> {
    const request = parse(registerRequest, input);
    return this.#uow.write(actor, (tx) => {
      const reading = { date: dateOf(tx.now), odometer: request.odometer };
      const vehicle = Vehicle.register(request.code, request, reading, tx.now);
      if (tx.vehicles.codeTaken(vehicle.code)) {
        throw new ConflictError(`Vehicle code ${vehicle.code} is already in use.`);
      }
      tx.vehicles.add(vehicle);
      tx.save();
      tx.readings.add(OdometerReading.record(vehicle.id, reading, null, tx.actor, tx.now));
      const checks = recheck(tx, vehicle);
      return { ...vehicleDto(vehicle), checks };
    });
  }

  update(actor: string, id: number, input: unknown): Promise<VehicleDetailsDto> {
    const request = parse(updateRequest, input);
    return this.#change(actor, id, (vehicle) => vehicle.update(request));
  }

  setActive(actor: string, id: number, isActive: boolean): Promise<VehicleDetailsDto> {
    return this.#change(actor, id, (vehicle) => vehicle.setActive(isActive));
  }

  followPlan(actor: string, id: number, input: unknown): Promise<VehicleDetailsDto> {
    const request = parse(followRequest, input);
    return this.#change(actor, id, (vehicle, tx) => {
      const plan = found(tx.plans.get(request.planId), "MaintenancePlan", request.planId);
      const date = notInFuture(request.lastServiceOn ?? dateOf(tx.now), "A last service", tx.now);
      vehicle.followPlan(plan, { date, odometer: request.lastServiceOdometer ?? vehicle.state.odometer });
    });
  }

  leavePlan(actor: string, id: number, planId: number): Promise<VehicleDetailsDto> {
    return this.#change(actor, id, (vehicle) => vehicle.leavePlan(planId));
  }

  readings(id: number, input: unknown): Paged<ReadingDto> {
    const page = parse(pageQuery, input);
    return this.#uow.read((tx) => mapPage(tx.readings.list(found(tx.vehicles.get(id), "Vehicle", id).id, page), recordDto));
  }

  addReading(actor: string, id: number, input: unknown): Promise<VehicleDetailsDto> {
    const request = parse(readingRequest, input);
    return this.#change(actor, id, (vehicle, tx) => {
      const date = notInFuture(request.date ?? dateOf(tx.now), "A reading", tx.now);
      vehicle.ensureActive();
      addReading(tx, vehicle, { date, odometer: request.odometer }, null);
    });
  }

  /** Takes back a reading that was a mistake. */
  removeReading(actor: string, id: number, readingId: number): Promise<VehicleDetailsDto> {
    return this.#change(actor, id, (vehicle, tx) => {
      const reading = tx.readings.get(readingId);
      const ofVehicle = found(reading?.state.vehicleId === id ? reading : undefined, "OdometerReading", readingId);
      const { serviceId } = ofVehicle.state;
      if (serviceId !== null) {
        throw new BusinessRuleError("reading_of_service", `This reading belongs to service ${serviceId}; void the service instead.`);
      }
      removeReading(tx, vehicle, ofVehicle);
    });
  }

  renewals(id: number, input: unknown): Paged<RenewalDto> {
    const page = parse(pageQuery, input);
    return this.#uow.read((tx) => mapPage(tx.renewals.list(found(tx.vehicles.get(id), "Vehicle", id).id, page), recordDto));
  }

  /** Extends a licence or roadworthy certificate. */
  renew(actor: string, id: number, input: unknown): Promise<VehicleDetailsDto> {
    const request = parse(renewalRequest, input);
    return this.#change(actor, id, (vehicle, tx) => {
      const previous = vehicle.renew(request.document, request.expiresOn);
      tx.renewals.add(Renewal.record(id, request, previous, tx.actor, dateOf(tx.now)));
    });
  }

  statusHistory(id: number, input: unknown): Paged<StatusChangeDto> {
    const page = parse(pageQuery, input);
    return this.#uow.read((tx) => mapPage(tx.statusChanges.list(found(tx.vehicles.get(id), "Vehicle", id).id, page), recordDto));
  }

  #change(actor: string, id: number, change: (vehicle: Vehicle, tx: Tx) => void): Promise<VehicleDetailsDto> {
    return this.#uow.write(actor, (tx) => {
      const vehicle = found(tx.vehicles.get(id), "Vehicle", id);
      change(vehicle, tx);
      const checks = recheck(tx, vehicle);
      return { ...vehicleDto(vehicle), checks };
    });
  }
}

function notInFuture(date: DateOnly, what: string, now: Date): DateOnly {
  if (date > dateOf(now)) {
    throw new BusinessRuleError("date_in_future", `${what} on ${date} is still to come.`);
  }
  return date;
}

function vehicleDto(vehicle: Vehicle): VehicleDto {
  const { version: _version, licenceState: _licence, roadworthyState: _roadworthy, ...state } = vehicle.state;
  return { ...state, id: vehicle.id };
}

/** A record in a list that is already about one vehicle. */
function recordDto<S extends { version: number; vehicleId: number }>(record: { state: S }): Omit<S, "version" | "vehicleId"> {
  const { version: _version, vehicleId: _vehicle, ...state } = record.state;
  return state;
}
