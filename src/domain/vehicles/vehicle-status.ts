import type { Due } from "../plans/service-due.js";

export const VehicleStatuses = ["Roadworthy", "DueSoon", "Overdue", "Grounded"] as const;
export type VehicleStatus = (typeof VehicleStatuses)[number];

export const DocumentKinds = ["Licence", "Roadworthy"] as const;
export type DocumentKind = (typeof DocumentKinds)[number];

export const CheckKinds = [...DocumentKinds, "Service"] as const;
export type CheckKind = (typeof CheckKinds)[number];

/** One thing that decides whether a vehicle may drive: a document or a planned service. */
export interface Check extends Due {
  kind: CheckKind;
  name: string;
  planId: number | null;
  /** Whether the vehicle may not drive while this is overdue. */
  isCritical: boolean;
}

/** The worst of a vehicle's checks. An overdue document or critical service grounds it. */
export function vehicleStatus(checks: readonly Check[]): VehicleStatus {
  const overdue = checks.filter((check) => check.state === "Overdue");
  if (overdue.some((check) => check.isCritical)) {
    return "Grounded";
  }
  if (overdue.length > 0) {
    return "Overdue";
  }
  return checks.some((check) => check.state === "DueSoon") ? "DueSoon" : "Roadworthy";
}
