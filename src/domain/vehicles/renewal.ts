import type { DateOnly } from "../common/dates.js";
import { AggregateRoot } from "../common/entity.js";
import { Guard } from "../common/guard.js";
import type { DocumentKind } from "./vehicle-status.js";

export interface RenewalDetails {
  document: DocumentKind;
  expiresOn: DateOnly;
  reference: string | null;
  fee: number;
}

export interface RenewalState extends RenewalDetails {
  id: number;
  version: number;
  vehicleId: number;
  previousExpiry: DateOnly;
  date: DateOnly;
  renewedBy: string;
}

/** A licence or roadworthy certificate extended to a later date. */
export class Renewal extends AggregateRoot {
  static readonly ReferenceMaxLength = 50;
  static readonly MaxFee = 1_000_000;

  readonly state: Readonly<RenewalState>;

  private constructor(state: RenewalState) {
    super(state.id, state.version);
    this.state = state;
  }

  static record(vehicleId: number, details: RenewalDetails, previousExpiry: DateOnly, actor: string, date: DateOnly): Renewal {
    return new Renewal({
      id: 0,
      version: 0,
      vehicleId,
      document: details.document,
      previousExpiry,
      expiresOn: details.expiresOn,
      reference: Guard.optionalText(details.reference, "Reference", Renewal.ReferenceMaxLength),
      fee: Guard.range(details.fee, "Fee", 0, Renewal.MaxFee),
      date,
      renewedBy: actor,
    });
  }

  static restore(state: RenewalState): Renewal {
    return new Renewal(state);
  }
}
