import { switchActive } from "../common/active.js";
import type { DateOnly } from "../common/dates.js";
import { AggregateRoot, Entity, type DomainEvent } from "../common/entity.js";
import { BusinessRuleError, NotFoundError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import type { MaintenancePlan } from "../plans/maintenance-plan.js";
import { documentDue, serviceDue, type DueState, type ServicePoint } from "../plans/service-due.js";
import { vehicleStatus, type Check, type DocumentKind, type VehicleStatus } from "./vehicle-status.js";

export interface VehicleDetails {
  description: string;
  licenceExpiry: DateOnly;
  roadworthyExpiry: DateOnly;
}

export interface VehicleState extends VehicleDetails {
  id: number;
  version: number;
  code: string;
  odometer: number;
  readOn: DateOnly;
  status: VehicleStatus;
  licenceState: DueState;
  roadworthyState: DueState;
  isActive: boolean;
  createdAt: Date;
}

export interface ScheduleState extends ServicePoint {
  planId: number;
  /** Where the schedule started, before any service on record. */
  startDate: DateOnly;
  startOdometer: number;
  state: DueState;
}

/** When a vehicle last had the service of a plan, and how far along the next one was when last checked. */
export class ServiceSchedule extends Entity {
  #state: ScheduleState;

  constructor(id: number, state: ScheduleState) {
    super(id);
    this.#state = state;
  }

  get state(): Readonly<ScheduleState> {
    return this.#state;
  }

  set(change: Partial<ScheduleState>): void {
    this.#state = { ...this.#state, ...change };
  }
}

interface VehicleEvent extends DomainEvent {
  readonly vehicleId: number;
  readonly vehicleCode: string;
}

export interface ServiceDue extends VehicleEvent {
  readonly type: "ServiceDue";
  readonly planId: number;
  readonly dueDate: DateOnly | null;
  readonly dueOdometer: number | null;
}

export interface ServiceOverdue extends VehicleEvent {
  readonly type: "ServiceOverdue";
  readonly planId: number;
}

export interface LicenceExpiring extends VehicleEvent {
  readonly type: "LicenceExpiring";
  readonly document: DocumentKind;
  readonly expiresOn: DateOnly;
}

export interface VehicleGrounded extends VehicleEvent {
  readonly type: "VehicleGrounded";
  readonly reasons: readonly string[];
}

export class Vehicle extends AggregateRoot {
  static readonly CodeMaxLength = 20;
  static readonly DescriptionMaxLength = 150;
  static readonly MaxOdometer = 5_000_000;
  static readonly DocumentWarnDays = 30;

  readonly state: Readonly<VehicleState>;
  readonly #state: VehicleState;
  #schedules: ServiceSchedule[];

  private constructor(state: VehicleState, schedules: readonly ServiceSchedule[]) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
    this.#schedules = [...schedules];
  }

  static register(code: string, details: VehicleDetails, reading: ServicePoint, now: Date): Vehicle {
    const vehicle = new Vehicle(
      {
        id: 0,
        version: 0,
        code: Guard.code(code, "Code", Vehicle.CodeMaxLength),
        description: "",
        licenceExpiry: details.licenceExpiry,
        roadworthyExpiry: details.roadworthyExpiry,
        odometer: Guard.range(reading.odometer, "Odometer", 0, Vehicle.MaxOdometer),
        readOn: reading.date,
        status: "Roadworthy",
        licenceState: "Ok",
        roadworthyState: "Ok",
        isActive: true,
        createdAt: now,
      },
      [],
    );
    vehicle.update(details);
    return vehicle;
  }

  static restore(state: VehicleState, schedules: readonly ServiceSchedule[]): Vehicle {
    return new Vehicle(state, schedules);
  }

  get code(): string {
    return this.#state.code;
  }

  get schedules(): readonly ServiceSchedule[] {
    return this.#schedules;
  }

  get planIds(): number[] {
    return this.#schedules.map((schedule) => schedule.state.planId);
  }

  update(details: VehicleDetails): void {
    this.#state.description = Guard.text(details.description, "Description", Vehicle.DescriptionMaxLength);
    this.#state.licenceExpiry = details.licenceExpiry;
    this.#state.roadworthyExpiry = details.roadworthyExpiry;
  }

  setActive(isActive: boolean): void {
    this.#state.isActive = switchActive(this.#state.isActive, isActive, "Vehicle", this.code);
  }

  ensureActive(): void {
    if (!this.#state.isActive) {
      throw new BusinessRuleError("vehicle_inactive", `Vehicle ${this.code} is out of service.`);
    }
  }

  /** Follows the latest reading, also when a later one turned out to be wrong and was removed. */
  setOdometer(latest: ServicePoint | undefined): void {
    if (!latest) {
      throw new BusinessRuleError("reading_required", `Vehicle ${this.code} keeps at least one odometer reading.`);
    }
    this.#state.odometer = latest.odometer;
    this.#state.readOn = latest.date;
  }

  /** Extends a document and returns when it expired before. */
  renew(document: DocumentKind, expiresOn: DateOnly): DateOnly {
    const field = document === "Licence" ? "licenceExpiry" : "roadworthyExpiry";
    const previous = this.#state[field];
    if (expiresOn <= previous) {
      throw new BusinessRuleError("renewal_not_later", `A renewal has to run past the current expiry date, ${previous}.`);
    }
    this.#state[field] = expiresOn;
    return previous;
  }

  /** <last> is when the vehicle last had this service; its current odometer counts as the start if it never did. */
  followPlan(plan: MaintenancePlan, last: ServicePoint): void {
    plan.ensureActive();
    if (this.planIds.includes(plan.id)) {
      throw new BusinessRuleError("plan_already_followed", `Vehicle ${this.code} already follows maintenance plan ${plan.code}.`);
    }
    if (last.odometer > this.#state.odometer) {
      throw new BusinessRuleError("service_after_odometer", "The last service cannot be at a higher odometer than the vehicle has now.");
    }
    const { date, odometer } = last;
    this.#schedules.push(new ServiceSchedule(0, { planId: plan.id, date, odometer, startDate: date, startOdometer: odometer, state: "Ok" }));
  }

  leavePlan(planId: number): void {
    const schedule = this.#schedule(planId);
    this.#schedules = this.#schedules.filter((s) => s !== schedule);
  }

  /** A service resets the schedule of its plans, unless a later one already did. */
  serviced(planIds: readonly number[], at: ServicePoint): void {
    for (const planId of planIds) {
      const schedule = this.#schedules.find((s) => s.state.planId === planId);
      if (!schedule) {
        throw new BusinessRuleError("plan_not_followed", `Vehicle ${this.code} does not follow maintenance plan ${planId}.`);
      }
      if (at.date >= schedule.state.date) {
        schedule.set({ date: at.date, odometer: at.odometer });
      }
    }
  }

  /** Goes back to the last service still on record, or to where the schedule started. */
  rewind(planId: number, last: ServicePoint | undefined): void {
    const schedule = this.#schedules.find((s) => s.state.planId === planId);
    if (schedule) {
      const { startDate, startOdometer } = schedule.state;
      const at = last && last.date >= startDate ? last : { date: startDate, odometer: startOdometer };
      schedule.set({ date: at.date, odometer: at.odometer });
    }
  }

  checks(plans: ReadonlyMap<number, MaintenancePlan>, today: DateOnly, dailyKm: number | null): Check[] {
    const { licenceExpiry, roadworthyExpiry, odometer } = this.#state;
    const document = (kind: DocumentKind, name: string, expiry: DateOnly): Check => ({
      kind,
      name,
      planId: null,
      isCritical: true,
      ...documentDue(expiry, today, Vehicle.DocumentWarnDays),
    });
    const services = this.#schedules.flatMap(({ state }): Check[] => {
      const plan = plans.get(state.planId)?.state;
      const due = plan && serviceDue(plan, state, odometer, today, dailyKm);
      return due ? [{ kind: "Service", name: plan.name, planId: state.planId, isCritical: plan.isCritical, ...due }] : [];
    });
    return [document("Licence", "Licence", licenceExpiry), document("Roadworthy", "Roadworthy certificate", roadworthyExpiry), ...services];
  }

  /** Brings the status up to date with the checks. Each change for the worse is reported once. */
  refresh(checks: readonly Check[], now: Date): void {
    for (const check of checks) {
      const before = this.#swapState(check);
      if (before !== check.state) {
        this.#report(check, now);
      }
    }
    const status = vehicleStatus(checks);
    if (status === "Grounded" && this.#state.status !== "Grounded") {
      const reasons = checks.filter((check) => check.isCritical && check.state === "Overdue").map((check) => check.name);
      this.#raise((about): VehicleGrounded => ({ type: "VehicleGrounded", ...about, reasons }), now);
    }
    this.#state.status = status;
  }

  #swapState(check: Check): DueState {
    const s = this.#state;
    let before: DueState;
    if (check.kind === "Licence") {
      before = s.licenceState;
      s.licenceState = check.state;
    } else if (check.kind === "Roadworthy") {
      before = s.roadworthyState;
      s.roadworthyState = check.state;
    } else {
      const schedule = this.#schedule(check.planId ?? 0);
      before = schedule.state.state;
      schedule.set({ state: check.state });
    }
    return before;
  }

  #report({ kind, state, planId, dueDate, dueOdometer }: Check, now: Date): void {
    if (kind !== "Service") {
      if (state === "DueSoon") {
        this.#raise((about): LicenceExpiring => ({ type: "LicenceExpiring", ...about, document: kind, expiresOn: dueDate ?? "" }), now);
      }
    } else if (state === "DueSoon") {
      this.#raise((about): ServiceDue => ({ type: "ServiceDue", ...about, planId: planId ?? 0, dueDate, dueOdometer }), now);
    } else if (state === "Overdue") {
      this.#raise((about): ServiceOverdue => ({ type: "ServiceOverdue", ...about, planId: planId ?? 0 }), now);
    }
  }

  #schedule(planId: number): ServiceSchedule {
    const schedule = this.#schedules.find((s) => s.state.planId === planId);
    if (!schedule) {
      throw new NotFoundError("ServiceSchedule", planId);
    }
    return schedule;
  }

  #raise(build: (about: Omit<VehicleEvent, "type">) => DomainEvent, now: Date): void {
    this.raise(() => build({ occurredAt: now, vehicleId: this.id, vehicleCode: this.code }));
  }
}
