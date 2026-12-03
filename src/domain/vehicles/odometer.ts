import { daysBetween } from "../common/dates.js";
import { AggregateRoot } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Formats } from "../common/formats.js";
import { round } from "../common/numbers.js";
import type { ServicePoint } from "../plans/service-due.js";

export interface ReadingState extends ServicePoint {
  id: number;
  version: number;
  vehicleId: number;
  /** The service it was read at, if any. */
  serviceId: number | null;
  recordedBy: string;
  recordedAt: Date;
}

export class OdometerReading extends AggregateRoot {
  readonly state: Readonly<ReadingState>;

  private constructor(state: ReadingState) {
    super(state.id, state.version);
    this.state = state;
  }

  static record(vehicleId: number, at: ServicePoint, serviceId: number | null, actor: string, now: Date): OdometerReading {
    const { date, odometer } = at;
    return new OdometerReading({ id: 0, version: 0, vehicleId, date, odometer, serviceId, recordedBy: actor, recordedAt: now });
  }

  static restore(state: ReadingState): OdometerReading {
    return new OdometerReading(state);
  }
}

/** An odometer can't go backwards: a reading has to fit between the ones before and after it. */
export function checkReading(reading: ServicePoint, previous: ServicePoint | undefined, next: ServicePoint | undefined): void {
  const { date, odometer } = reading;
  if (previous && odometer < previous.odometer) {
    throw new BusinessRuleError(
      "odometer_backwards",
      `The odometer was at ${Formats.whole(previous.odometer)} km on ${previous.date}; ${Formats.whole(odometer)} km on ${date} is less.`,
    );
  }
  if (next && odometer > next.odometer) {
    throw new BusinessRuleError(
      "odometer_backwards",
      `The odometer was at ${Formats.whole(next.odometer)} km on ${next.date}; ${Formats.whole(odometer)} km on ${date} is more.`,
    );
  }
}

/** Kilometres a day between the first and the last reading, or null when they are too close together to tell. */
export function dailyDistance(readings: readonly ServicePoint[]): number | null {
  const [first] = readings;
  const last = readings[readings.length - 1];
  if (!first || !last || daysBetween(first.date, last.date) < 7) {
    return null;
  }
  return round((last.odometer - first.odometer) / daysBetween(first.date, last.date), 1);
}
