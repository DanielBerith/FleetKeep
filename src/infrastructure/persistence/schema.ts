import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const auditEntries = sqliteTable(
  "audit_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    changes: text("changes").notNull(),
    actor: text("actor").notNull(),
    occurredAt: text("occurred_at").notNull(),
  },
  (t) => [index("ix_audit_entries_entity").on(t.entityType, t.entityId), index("ix_audit_entries_occurred_at").on(t.occurredAt)],
);

export const maintenancePlans = sqliteTable(
  "maintenance_plans",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    intervalKm: integer("interval_km"),
    intervalMonths: integer("interval_months"),
    warnKm: integer("warn_km").notNull(),
    warnDays: integer("warn_days").notNull(),
    isCritical: integer("is_critical", { mode: "boolean" }).notNull(),
    isActive: integer("is_active", { mode: "boolean" }).notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("ux_maintenance_plans_code").on(t.code)],
);

export const vehicles = sqliteTable(
  "vehicles",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    description: text("description").notNull(),
    odometer: integer("odometer").notNull(),
    readOn: text("read_on").notNull(),
    licenceExpiry: text("licence_expiry").notNull(),
    roadworthyExpiry: text("roadworthy_expiry").notNull(),
    status: text("status").notNull(),
    licenceState: text("licence_state").notNull(),
    roadworthyState: text("roadworthy_state").notNull(),
    isActive: integer("is_active", { mode: "boolean" }).notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("ux_vehicles_code").on(t.code), index("ix_vehicles_status").on(t.status)],
);

export const serviceSchedules = sqliteTable(
  "service_schedules",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    vehicleId: integer("vehicle_id")
      .notNull()
      .references(() => vehicles.id),
    planId: integer("plan_id")
      .notNull()
      .references(() => maintenancePlans.id),
    date: text("last_service_on").notNull(),
    odometer: integer("last_service_odometer").notNull(),
    startDate: text("start_date").notNull(),
    startOdometer: integer("start_odometer").notNull(),
    state: text("state").notNull(),
  },
  (t) => [uniqueIndex("ux_service_schedules_vehicle_plan").on(t.vehicleId, t.planId)],
);

export const odometerReadings = sqliteTable(
  "odometer_readings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    vehicleId: integer("vehicle_id")
      .notNull()
      .references(() => vehicles.id),
    date: text("date").notNull(),
    odometer: integer("odometer").notNull(),
    serviceId: integer("service_id").references(() => serviceRecords.id),
    recordedBy: text("recorded_by").notNull(),
    recordedAt: text("recorded_at").notNull(),
  },
  (t) => [index("ix_odometer_readings_vehicle_date").on(t.vehicleId, t.date), index("ix_odometer_readings_date").on(t.date)],
);

export const renewals = sqliteTable(
  "renewals",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    vehicleId: integer("vehicle_id")
      .notNull()
      .references(() => vehicles.id),
    document: text("document").notNull(),
    previousExpiry: text("previous_expiry").notNull(),
    expiresOn: text("expires_on").notNull(),
    reference: text("reference"),
    fee: real("fee").notNull(),
    date: text("date").notNull(),
    renewedBy: text("renewed_by").notNull(),
  },
  (t) => [index("ix_renewals_vehicle_date").on(t.vehicleId, t.date), index("ix_renewals_date").on(t.date)],
);

export const statusChanges = sqliteTable(
  "status_changes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    vehicleId: integer("vehicle_id")
      .notNull()
      .references(() => vehicles.id),
    from: text("from_status").notNull(),
    to: text("to_status").notNull(),
    reasons: text("reasons").notNull(),
    changedAt: text("changed_at").notNull(),
  },
  (t) => [index("ix_status_changes_vehicle").on(t.vehicleId), index("ix_status_changes_changed_at").on(t.changedAt)],
);

export const serviceRecords = sqliteTable(
  "service_records",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    vehicleId: integer("vehicle_id")
      .notNull()
      .references(() => vehicles.id),
    date: text("date").notNull(),
    odometer: integer("odometer").notNull(),
    description: text("description").notNull(),
    workshop: text("workshop"),
    labour: real("labour").notNull(),
    parts: real("parts").notNull(),
    status: text("status").notNull(),
    voidReason: text("void_reason"),
    recordedBy: text("recorded_by").notNull(),
    recordedAt: text("recorded_at").notNull(),
  },
  (t) => [index("ix_service_records_vehicle_date").on(t.vehicleId, t.date), index("ix_service_records_date").on(t.date)],
);

export const completedPlans = sqliteTable(
  "completed_plans",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    serviceId: integer("service_id")
      .notNull()
      .references(() => serviceRecords.id),
    planId: integer("plan_id")
      .notNull()
      .references(() => maintenancePlans.id),
  },
  (t) => [uniqueIndex("ux_completed_plans_service_plan").on(t.serviceId, t.planId)],
);
