import type { DateOnly } from "../common/dates.js";
import { monthOf, monthsBetween, shiftMonth, type Month } from "../common/months.js";
import { round, sumBy } from "../common/numbers.js";

export interface CostItem {
  date: DateOnly;
  kind: "PlannedService" | "Repair" | "Renewal";
  labour: number;
  parts: number;
  fees: number;
}

export interface CostTotals {
  services: number;
  labour: number;
  parts: number;
  fees: number;
  total: number;
  /** The part of the total spent on work that completed no maintenance plan. */
  repairs: number;
}

export interface CostHistory extends CostTotals {
  distance: number;
  costPerKm: number | null;
  months: (CostTotals & { month: Month })[];
}

export function totalCosts(items: readonly CostItem[]): CostTotals {
  const labour = sumBy(items, (c) => c.labour);
  const parts = sumBy(items, (c) => c.parts);
  const fees = sumBy(items, (c) => c.fees);
  return {
    services: items.filter((c) => c.kind !== "Renewal").length,
    labour,
    parts,
    fees,
    total: round(labour + parts + fees),
    repairs: sumBy(items, (c) => (c.kind === "Repair" ? c.labour + c.parts : 0)),
  };
}

/** Costs in a period, in total and for every month of it. */
export function costHistory(items: readonly CostItem[], from: DateOnly, to: DateOnly, distance: number): CostHistory {
  const totals = totalCosts(items);
  const byMonth = Map.groupBy(items, (c) => monthOf(c.date));
  const months = Array.from({ length: monthsBetween(monthOf(from), monthOf(to)) + 1 }, (_, i) => {
    const month = shiftMonth(monthOf(from), i);
    return { month, ...totalCosts(byMonth.get(month) ?? []) };
  });
  return { ...totals, distance, costPerKm: distance > 0 ? round(totals.total / distance) : null, months };
}
