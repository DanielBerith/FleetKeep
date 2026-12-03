import { AuditService } from "./audit/audit-service.js";
import { PlanService } from "./plans/plan-service.js";
import type { AppUnitOfWork, Repositories } from "./repositories.js";
import { ServiceRecordService } from "./services/service-record-service.js";
import { FleetService } from "./vehicles/fleet-service.js";
import { VehicleService } from "./vehicles/vehicle-service.js";

export interface Services {
  plans: PlanService;
  vehicles: VehicleService;
  fleet: FleetService;
  records: ServiceRecordService;
  audit: AuditService<Repositories>;
}

export function createServices(uow: AppUnitOfWork): Services {
  return {
    plans: new PlanService(uow),
    vehicles: new VehicleService(uow),
    fleet: new FleetService(uow),
    records: new ServiceRecordService(uow),
    audit: new AuditService(uow),
  };
}
