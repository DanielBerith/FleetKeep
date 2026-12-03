CREATE TABLE `audit_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`summary` text NOT NULL,
	`changes` text NOT NULL,
	`actor` text NOT NULL,
	`occurred_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ix_audit_entries_entity` ON `audit_entries` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `ix_audit_entries_occurred_at` ON `audit_entries` (`occurred_at`);--> statement-breakpoint
CREATE TABLE `completed_plans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`service_id` integer NOT NULL,
	`plan_id` integer NOT NULL,
	FOREIGN KEY (`service_id`) REFERENCES `service_records`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`plan_id`) REFERENCES `maintenance_plans`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_completed_plans_service_plan` ON `completed_plans` (`service_id`,`plan_id`);--> statement-breakpoint
CREATE TABLE `maintenance_plans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`interval_km` integer,
	`interval_months` integer,
	`warn_km` integer NOT NULL,
	`warn_days` integer NOT NULL,
	`is_critical` integer NOT NULL,
	`is_active` integer NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_maintenance_plans_code` ON `maintenance_plans` (`code`);--> statement-breakpoint
CREATE TABLE `odometer_readings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`vehicle_id` integer NOT NULL,
	`date` text NOT NULL,
	`odometer` integer NOT NULL,
	`service_id` integer,
	`recorded_by` text NOT NULL,
	`recorded_at` text NOT NULL,
	FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`service_id`) REFERENCES `service_records`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_odometer_readings_vehicle_date` ON `odometer_readings` (`vehicle_id`,`date`);--> statement-breakpoint
CREATE INDEX `ix_odometer_readings_date` ON `odometer_readings` (`date`);--> statement-breakpoint
CREATE TABLE `renewals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`vehicle_id` integer NOT NULL,
	`document` text NOT NULL,
	`previous_expiry` text NOT NULL,
	`expires_on` text NOT NULL,
	`reference` text,
	`fee` real NOT NULL,
	`date` text NOT NULL,
	`renewed_by` text NOT NULL,
	FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_renewals_vehicle_date` ON `renewals` (`vehicle_id`,`date`);--> statement-breakpoint
CREATE INDEX `ix_renewals_date` ON `renewals` (`date`);--> statement-breakpoint
CREATE TABLE `service_records` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`vehicle_id` integer NOT NULL,
	`date` text NOT NULL,
	`odometer` integer NOT NULL,
	`description` text NOT NULL,
	`workshop` text,
	`labour` real NOT NULL,
	`parts` real NOT NULL,
	`status` text NOT NULL,
	`void_reason` text,
	`recorded_by` text NOT NULL,
	`recorded_at` text NOT NULL,
	FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_service_records_vehicle_date` ON `service_records` (`vehicle_id`,`date`);--> statement-breakpoint
CREATE INDEX `ix_service_records_date` ON `service_records` (`date`);--> statement-breakpoint
CREATE TABLE `service_schedules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`vehicle_id` integer NOT NULL,
	`plan_id` integer NOT NULL,
	`last_service_on` text NOT NULL,
	`last_service_odometer` integer NOT NULL,
	`start_date` text NOT NULL,
	`start_odometer` integer NOT NULL,
	`state` text NOT NULL,
	FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`plan_id`) REFERENCES `maintenance_plans`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_service_schedules_vehicle_plan` ON `service_schedules` (`vehicle_id`,`plan_id`);--> statement-breakpoint
CREATE TABLE `status_changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`vehicle_id` integer NOT NULL,
	`from_status` text NOT NULL,
	`to_status` text NOT NULL,
	`reasons` text NOT NULL,
	`changed_at` text NOT NULL,
	FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_status_changes_vehicle` ON `status_changes` (`vehicle_id`);--> statement-breakpoint
CREATE INDEX `ix_status_changes_changed_at` ON `status_changes` (`changed_at`);--> statement-breakpoint
CREATE TABLE `vehicles` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`code` text NOT NULL,
	`description` text NOT NULL,
	`odometer` integer NOT NULL,
	`read_on` text NOT NULL,
	`licence_expiry` text NOT NULL,
	`roadworthy_expiry` text NOT NULL,
	`status` text NOT NULL,
	`licence_state` text NOT NULL,
	`roadworthy_state` text NOT NULL,
	`is_active` integer NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_vehicles_code` ON `vehicles` (`code`);--> statement-breakpoint
CREATE INDEX `ix_vehicles_status` ON `vehicles` (`status`);