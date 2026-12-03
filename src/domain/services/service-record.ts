import { dateOf } from "../common/dates.js";
import { AggregateRoot, Entity } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import { round } from "../common/numbers.js";
import { StatusTransitions } from "../common/status-transitions.js";
import type { ServicePoint } from "../plans/service-due.js";

export const ServiceStatuses = ["Recorded", "Voided"] as const;
export type ServiceStatus = (typeof ServiceStatuses)[number];

export interface ServiceDetails extends ServicePoint {
  description: string;
  workshop: string | null;
  labour: number;
  parts: number;
}

export interface ServiceState extends ServiceDetails {
  id: number;
  version: number;
  vehicleId: number;
  status: ServiceStatus;
  voidReason: string | null;
  recordedBy: string;
  recordedAt: Date;
}

/** Ties a service to a maintenance plan it completed. */
export class CompletedPlan extends Entity {
  readonly planId: number;

  constructor(id: number, planId: number) {
    super(id);
    this.planId = planId;
  }
}

/** Work done on a vehicle. Without plans it is a repair, which costs money but resets no schedule. */
export class ServiceRecord extends AggregateRoot {
  static readonly DescriptionMaxLength = 300;
  static readonly WorkshopMaxLength = 100;
  static readonly ReasonMaxLength = 300;
  static readonly MaxCost = 10_000_000;
  static readonly Transitions = new StatusTransitions<ServiceStatus>("Service", ServiceStatuses).allow("Recorded", "Voided");

  readonly state: Readonly<ServiceState>;
  readonly #state: ServiceState;
  readonly plans: readonly CompletedPlan[];

  private constructor(state: ServiceState, plans: readonly CompletedPlan[]) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
    this.plans = plans;
  }

  static record(vehicleId: number, details: ServiceDetails, planIds: readonly number[], actor: string, now: Date): ServiceRecord {
    if (details.date > dateOf(now)) {
      throw new BusinessRuleError("date_in_future", `A service on ${details.date} is still to come.`);
    }
    return new ServiceRecord(
      {
        id: 0,
        version: 0,
        vehicleId,
        date: details.date,
        odometer: details.odometer,
        description: Guard.text(details.description, "Description", ServiceRecord.DescriptionMaxLength),
        workshop: Guard.optionalText(details.workshop, "Workshop", ServiceRecord.WorkshopMaxLength),
        labour: Guard.range(details.labour, "Labour", 0, ServiceRecord.MaxCost),
        parts: Guard.range(details.parts, "Parts", 0, ServiceRecord.MaxCost),
        status: "Recorded",
        voidReason: null,
        recordedBy: actor,
        recordedAt: now,
      },
      planIds.map((planId) => new CompletedPlan(0, planId)),
    );
  }

  static restore(state: ServiceState, plans: readonly CompletedPlan[]): ServiceRecord {
    return new ServiceRecord(state, plans);
  }

  get cost(): number {
    return round(this.#state.labour + this.#state.parts);
  }

  void(reason: string): void {
    ServiceRecord.Transitions.ensureCanTransition(this.#state.status, "Voided");
    this.#state.voidReason = Guard.text(reason, "Reason", ServiceRecord.ReasonMaxLength);
    this.#state.status = "Voided";
  }
}
