import { z } from "zod";
import { MaintenancePlan, type PlanState } from "../../domain/plans/maintenance-plan.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import { boolean, code, integer, object, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork } from "../repositories.js";

const interval = (max: number) =>
  integer(1, max)
    .nullish()
    .transform((value) => value ?? null);

const details = {
  name: text(MaintenancePlan.NameMaxLength),
  intervalKm: interval(MaintenancePlan.MaxIntervalKm),
  intervalMonths: interval(MaintenancePlan.MaxIntervalMonths),
  warnKm: integer(0, MaintenancePlan.MaxIntervalKm).default(1_000),
  warnDays: integer(0, 365).default(14),
  isCritical: boolean().default(false),
};

const createRequest = object({ code: code(MaintenancePlan.CodeMaxLength), ...details });

const updateRequest = object(details);

const planQuery = z.object({ search: query.text(), isActive: query.boolean(), ...pagingShape });

export type PlanDto = Omit<PlanState, "version">;

export class PlanService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<PlanDto> {
    const filter = parse(planQuery, input);
    return this.#uow.read((tx) => mapPage(tx.plans.list(filter), planDto));
  }

  get(id: number): PlanDto {
    return this.#uow.read((tx) => planDto(found(tx.plans.get(id), "MaintenancePlan", id)));
  }

  create(actor: string, input: unknown): Promise<PlanDto> {
    const request = parse(createRequest, input);
    return this.#uow.write(actor, (tx) => {
      const plan = MaintenancePlan.create(request.code, request, tx.now);
      if (tx.plans.codeTaken(plan.code)) {
        throw new ConflictError(`Maintenance plan code ${plan.code} is already in use.`);
      }
      tx.plans.add(plan);
      tx.save();
      return planDto(plan);
    });
  }

  update(actor: string, id: number, input: unknown): Promise<PlanDto> {
    const request = parse(updateRequest, input);
    return this.#change(actor, id, (plan) => plan.update(request));
  }

  setActive(actor: string, id: number, isActive: boolean): Promise<PlanDto> {
    return this.#change(actor, id, (plan) => plan.setActive(isActive));
  }

  #change(actor: string, id: number, change: (plan: MaintenancePlan) => void): Promise<PlanDto> {
    return this.#uow.write(actor, (tx) => {
      const plan = found(tx.plans.get(id), "MaintenancePlan", id);
      change(plan);
      return planDto(plan);
    });
  }
}

function planDto(plan: MaintenancePlan): PlanDto {
  const { version: _version, ...state } = plan.state;
  return { ...state, id: plan.id };
}
