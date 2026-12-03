import { addDays, addMonths, daysBetween, minDate, type DateOnly } from "../common/dates.js";

export const DueStates = ["Ok", "DueSoon", "Overdue"] as const;
export type DueState = (typeof DueStates)[number];

export interface ServiceInterval {
  intervalKm: number | null;
  intervalMonths: number | null;
  warnKm: number;
  warnDays: number;
}

export interface ServicePoint {
  date: DateOnly;
  odometer: number;
}

export interface Due {
  state: DueState;
  dueDate: DateOnly | null;
  dueOdometer: number | null;
  daysLeft: number | null;
  kmLeft: number | null;
  /** When it is likely to come due, taking into account how far the vehicle drives. */
  expectedDate: DateOnly | null;
}

/** A service is due at the distance or on the date, whichever comes first, counted from the last one. */
export function serviceDue(
  interval: ServiceInterval,
  last: ServicePoint,
  odometer: number,
  today: DateOnly,
  dailyKm: number | null,
): Due {
  const dueDate = interval.intervalMonths === null ? null : addMonths(last.date, interval.intervalMonths);
  const dueOdometer = interval.intervalKm === null ? null : last.odometer + interval.intervalKm;
  const daysLeft = dueDate === null ? null : daysBetween(today, dueDate);
  const kmLeft = dueOdometer === null ? null : dueOdometer - odometer;
  const within = (days: number, km: number) => (daysLeft !== null && daysLeft <= days) || (kmLeft !== null && kmLeft <= km);
  const state = within(-1, -1) ? "Overdue" : within(interval.warnDays, interval.warnKm) ? "DueSoon" : "Ok";
  return { state, dueDate, dueOdometer, daysLeft, kmLeft, expectedDate: earliest(dueDate, reachedOn(kmLeft, dailyKm, today)) };
}

/** A licence or certificate is valid up to and including its expiry date. */
export function documentDue(expiresOn: DateOnly, today: DateOnly, warnDays: number): Due {
  const daysLeft = daysBetween(today, expiresOn);
  const state = daysLeft < 0 ? "Overdue" : daysLeft <= warnDays ? "DueSoon" : "Ok";
  return { state, dueDate: expiresOn, dueOdometer: null, daysLeft, kmLeft: null, expectedDate: expiresOn };
}

function reachedOn(kmLeft: number | null, dailyKm: number | null, today: DateOnly): DateOnly | null {
  if (kmLeft === null) {
    return null;
  }
  if (kmLeft <= 0) {
    return today;
  }
  return dailyKm ? addDays(today, Math.floor(kmLeft / dailyKm)) : null;
}

function earliest(a: DateOnly | null, b: DateOnly | null): DateOnly | null {
  return a !== null && b !== null ? minDate(a, b) : (a ?? b);
}
