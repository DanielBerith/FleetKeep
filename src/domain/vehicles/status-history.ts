import { addDays, dateOf, daysBetween, maxDate, type DateOnly } from "../common/dates.js";
import { AggregateRoot } from "../common/entity.js";
import type { Check, VehicleStatus } from "./vehicle-status.js";

export interface StatusChangeState {
  id: number;
  version: number;
  vehicleId: number;
  from: VehicleStatus;
  to: VehicleStatus;
  /** What was due or overdue at the time. */
  reasons: string;
  changedAt: Date;
}

export class StatusChange extends AggregateRoot {
  readonly state: Readonly<StatusChangeState>;

  private constructor(state: StatusChangeState) {
    super(state.id, state.version);
    this.state = state;
  }

  static record(vehicleId: number, from: VehicleStatus, to: VehicleStatus, checks: readonly Check[], now: Date): StatusChange {
    const reasons = checks.filter((check) => check.state !== "Ok").map((check) => check.name);
    return new StatusChange({ id: 0, version: 0, vehicleId, from, to, reasons: reasons.join(", "), changedAt: now });
  }

  static restore(state: StatusChangeState): StatusChange {
    return new StatusChange(state);
  }
}

/** Days from <from> up to and including <to> that a vehicle was grounded, given its changes up to <to>, oldest first. */
export function groundedDays(changes: readonly Pick<StatusChangeState, "to" | "changedAt">[], from: DateOnly, to: DateOnly): number {
  let days = 0;
  changes.forEach((change, i) => {
    const next = changes[i + 1];
    const end = next ? dateOf(next.changedAt) : addDays(to, 1);
    if (change.to === "Grounded" && end > from) {
      days += daysBetween(maxDate(dateOf(change.changedAt), from), end);
    }
  });
  return days;
}
