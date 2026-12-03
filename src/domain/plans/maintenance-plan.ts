import { switchActive } from "../common/active.js";
import { AggregateRoot } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import type { ServiceInterval } from "./service-due.js";

export interface PlanDetails extends ServiceInterval {
  name: string;
  /** Whether a vehicle may not drive while this service is overdue. */
  isCritical: boolean;
}

export interface PlanState extends PlanDetails {
  id: number;
  version: number;
  code: string;
  isActive: boolean;
  createdAt: Date;
}

/** Changed intervals apply to every vehicle on the plan from the next status update. */
export class MaintenancePlan extends AggregateRoot {
  static readonly CodeMaxLength = 20;
  static readonly NameMaxLength = 100;
  static readonly MaxIntervalKm = 500_000;
  static readonly MaxIntervalMonths = 120;

  readonly state: Readonly<PlanState>;
  readonly #state: PlanState;

  private constructor(state: PlanState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static create(code: string, details: PlanDetails, now: Date): MaintenancePlan {
    const plan = new MaintenancePlan({
      id: 0,
      version: 0,
      code: Guard.code(code, "Code", MaintenancePlan.CodeMaxLength),
      name: "",
      intervalKm: null,
      intervalMonths: null,
      warnKm: 0,
      warnDays: 0,
      isCritical: false,
      isActive: true,
      createdAt: now,
    });
    plan.update(details);
    return plan;
  }

  static restore(state: PlanState): MaintenancePlan {
    return new MaintenancePlan(state);
  }

  get code(): string {
    return this.#state.code;
  }

  update(details: PlanDetails): void {
    const { intervalKm, intervalMonths, warnKm, warnDays, isCritical } = details;
    if (intervalKm === null && intervalMonths === null) {
      throw new BusinessRuleError("interval_required", "A maintenance plan needs an interval by distance, by months, or both.");
    }
    if (intervalKm !== null && warnKm >= intervalKm) {
      throw new BusinessRuleError("warning_too_early", "The warning distance must be below the interval.");
    }
    const s = this.#state;
    s.name = Guard.text(details.name, "Name", MaintenancePlan.NameMaxLength);
    s.intervalKm = intervalKm;
    s.intervalMonths = intervalMonths;
    s.warnKm = warnKm;
    s.warnDays = warnDays;
    s.isCritical = isCritical;
  }

  setActive(isActive: boolean): void {
    this.#state.isActive = switchActive(this.#state.isActive, isActive, "Maintenance plan", this.code);
  }

  /** Vehicles already on an inactive plan stay on it. */
  ensureActive(): void {
    if (!this.#state.isActive) {
      throw new BusinessRuleError("maintenance_plan_inactive", `Maintenance plan ${this.code} is inactive and takes no new vehicles.`);
    }
  }
}
