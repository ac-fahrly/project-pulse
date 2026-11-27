CREATE TABLE `permission` (
	`code` text PRIMARY KEY NOT NULL,
	`description` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `role` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`name` text NOT NULL,
	`system_key` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenant`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `role_tenant_name_uq` ON `role` (`tenant_id`,`name`);--> statement-breakpoint
CREATE TABLE `role_assignment` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role_id` text NOT NULL,
	`scope` text NOT NULL,
	`scope_id` text,
	`valid_from` text,
	`valid_until` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `role_assignment_user_idx` ON `role_assignment` (`tenant_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `role_permission` (
	`tenant_id` text NOT NULL,
	`role_id` text NOT NULL,
	`permission_code` text NOT NULL,
	PRIMARY KEY(`tenant_id`, `role_id`, `permission_code`),
	FOREIGN KEY (`permission_code`) REFERENCES `permission`(`code`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `tenant` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`short_code` text,
	`country` text DEFAULT 'DE' NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE TABLE `user_account` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`shortcode` text NOT NULL,
	`email` text,
	`password_hash` text,
	`employee_id` text,
	`is_locked` integer DEFAULT false NOT NULL,
	`last_login_at` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenant`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `user_account_employee_idx` ON `user_account` (`tenant_id`,`employee_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `user_account_tenant_shortcode_uq` ON `user_account` (`tenant_id`,`shortcode`);--> statement-breakpoint
CREATE UNIQUE INDEX `user_account_tenant_email_uq` ON `user_account` (`tenant_id`,`email`);--> statement-breakpoint
CREATE TABLE `employee` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`shortcode` text NOT NULL,
	`first_name` text NOT NULL,
	`last_name` text NOT NULL,
	`personnel_no` text,
	`email` text,
	`phone` text,
	`birth_date` text,
	`entry_date` text,
	`exit_date` text,
	`category` text DEFAULT 'project' NOT NULL,
	`status` text DEFAULT 'aktiv' NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `employee_tenant_id_uq` ON `employee` (`tenant_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `employee_tenant_shortcode_uq` ON `employee` (`tenant_id`,`shortcode`);--> statement-breakpoint
CREATE TABLE `employee_fte_period` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`employee_id` text NOT NULL,
	`fte` real NOT NULL,
	`valid_from` text NOT NULL,
	`valid_until` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `employee_fte_period_emp_idx` ON `employee_fte_period` (`tenant_id`,`employee_id`,`valid_from`);--> statement-breakpoint
CREATE TABLE `employee_team_period` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`employee_id` text NOT NULL,
	`team_id` text NOT NULL,
	`valid_from` text NOT NULL,
	`valid_until` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `employee_team_period_emp_idx` ON `employee_team_period` (`tenant_id`,`employee_id`,`valid_from`);--> statement-breakpoint
CREATE TABLE `org_unit` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`parent_id` text,
	`name` text NOT NULL,
	`short_code` text,
	`street` text,
	`postal_code` text,
	`city` text,
	`country` text,
	`is_profit_center` integer DEFAULT false NOT NULL,
	`holiday_country` text,
	`holiday_region` text,
	`notes` text,
	`active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `org_unit_parent_idx` ON `org_unit` (`tenant_id`,`parent_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `org_unit_tenant_id_uq` ON `org_unit` (`tenant_id`,`id`);--> statement-breakpoint
CREATE TABLE `team` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`org_unit_id` text NOT NULL,
	`name` text NOT NULL,
	`is_overhead` integer DEFAULT false NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`margin_pct` real,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `team_org_unit_idx` ON `team` (`tenant_id`,`org_unit_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `team_tenant_id_uq` ON `team` (`tenant_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `team_tenant_name_uq` ON `team` (`tenant_id`,`name`);--> statement-breakpoint
CREATE TABLE `team_leader_assignment` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`team_id` text NOT NULL,
	`employee_id` text NOT NULL,
	`valid_from` text NOT NULL,
	`valid_until` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `team_leader_team_idx` ON `team_leader_assignment` (`tenant_id`,`team_id`,`valid_from`);--> statement-breakpoint
CREATE TABLE `address` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`name2` text,
	`street` text,
	`postal_code` text,
	`city` text,
	`country` text DEFAULT 'DE' NOT NULL,
	`email` text,
	`phone` text,
	`vat_id` text,
	`notes` text,
	`active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `address_name_idx` ON `address` (`tenant_id`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `address_tenant_id_uq` ON `address` (`tenant_id`,`id`);--> statement-breakpoint
CREATE TABLE `project_address_role` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`project_id` text NOT NULL,
	`address_id` text NOT NULL,
	`role` text NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `project_address_role_project_idx` ON `project_address_role` (`tenant_id`,`project_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `project_address_role_uq` ON `project_address_role` (`tenant_id`,`project_id`,`address_id`,`role`);--> statement-breakpoint
CREATE TABLE `phase` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`short_code` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`planned_hours` integer DEFAULT 0 NOT NULL,
	`budget_cents` integer DEFAULT 0 NOT NULL,
	`fee_key` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `phase_project_idx` ON `phase` (`tenant_id`,`project_id`,`sort_order`);--> statement-breakpoint
CREATE UNIQUE INDEX `phase_tenant_id_uq` ON `phase` (`tenant_id`,`id`);--> statement-breakpoint
CREATE TABLE `phase_progress` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`phase_id` text NOT NULL,
	`reported_at` text NOT NULL,
	`progress_pct` integer NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `phase_progress_phase_idx` ON `phase_progress` (`tenant_id`,`phase_id`,`reported_at`);--> statement-breakpoint
CREATE TABLE `project` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`number` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`status` text DEFAULT 'planned' NOT NULL,
	`lead_employee_id` text,
	`team_id` text,
	`org_unit_id` text,
	`order_cents` integer DEFAULT 0 NOT NULL,
	`margin_pct` real,
	`vat_rate_pct` real DEFAULT 19 NOT NULL,
	`vat_mode` text DEFAULT 'standard' NOT NULL,
	`is_overhead` integer DEFAULT false NOT NULL,
	`start_date` text,
	`end_date` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `project_status_idx` ON `project` (`tenant_id`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `project_tenant_id_uq` ON `project` (`tenant_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `project_tenant_number_uq` ON `project` (`tenant_id`,`number`);--> statement-breakpoint
CREATE TABLE `project_lead_period` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`project_id` text NOT NULL,
	`employee_id` text NOT NULL,
	`valid_from` text NOT NULL,
	`valid_until` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `project_lead_period_project_idx` ON `project_lead_period` (`tenant_id`,`project_id`,`valid_from`);--> statement-breakpoint
CREATE TABLE `project_placement` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`project_id` text NOT NULL,
	`team_id` text NOT NULL,
	`valid_from` text NOT NULL,
	`valid_until` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `project_placement_project_idx` ON `project_placement` (`tenant_id`,`project_id`,`valid_from`);--> statement-breakpoint
CREATE TABLE `task_plan_note` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`task_id` text NOT NULL,
	`text` text NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `task_plan_note_task_idx` ON `task_plan_note` (`tenant_id`,`task_id`);--> statement-breakpoint
CREATE TABLE `task_plan_task` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`employee_id` text NOT NULL,
	`week_monday` text NOT NULL,
	`text` text NOT NULL,
	`kind` text DEFAULT 'task' NOT NULL,
	`project_id` text,
	`phase_id` text,
	`progress_pct` integer DEFAULT 0 NOT NULL,
	`decided_by` text,
	`decided_at` text,
	`decided_state` text,
	`rejection_reason` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `task_plan_task_emp_week_idx` ON `task_plan_task` (`tenant_id`,`employee_id`,`week_monday`);--> statement-breakpoint
CREATE TABLE `absence` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`employee_id` text NOT NULL,
	`absence_type_id` text NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`half_day_start` integer DEFAULT false NOT NULL,
	`half_day_end` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'submitted' NOT NULL,
	`approved_by` text,
	`approved_at` text,
	`reason` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `absence_employee_idx` ON `absence` (`tenant_id`,`employee_id`,`start_date`);--> statement-breakpoint
CREATE INDEX `absence_status_idx` ON `absence` (`tenant_id`,`status`);--> statement-breakpoint
CREATE TABLE `absence_type` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`name` text NOT NULL,
	`system_key` text,
	`counts_as_absence` integer DEFAULT true NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `absence_type_tenant_id_uq` ON `absence_type` (`tenant_id`,`id`);--> statement-breakpoint
CREATE TABLE `invoice_line` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`invoice_id` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`phase_id` text,
	`description` text NOT NULL,
	`quantity` integer DEFAULT 1 NOT NULL,
	`unit_price_cents` integer DEFAULT 0 NOT NULL,
	`net_cents` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `invoice_line_invoice_idx` ON `invoice_line` (`tenant_id`,`invoice_id`,`sort_order`);--> statement-breakpoint
CREATE TABLE `invoice_out` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`project_id` text NOT NULL,
	`kind` text DEFAULT 'partial' NOT NULL,
	`number` text,
	`issue_date` text,
	`service_from` text,
	`service_until` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`recipient_address_id` text,
	`recipient_snapshot` text,
	`vat_rate_pct` integer DEFAULT 19 NOT NULL,
	`net_cents` integer DEFAULT 0 NOT NULL,
	`vat_cents` integer DEFAULT 0 NOT NULL,
	`gross_cents` integer DEFAULT 0 NOT NULL,
	`paid_cents` integer DEFAULT 0 NOT NULL,
	`payment_due_days` integer DEFAULT 14 NOT NULL,
	`approved_by` text,
	`approved_at` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `invoice_out_project_idx` ON `invoice_out` (`tenant_id`,`project_id`);--> statement-breakpoint
CREATE INDEX `invoice_out_status_idx` ON `invoice_out` (`tenant_id`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `invoice_out_tenant_id_uq` ON `invoice_out` (`tenant_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `invoice_out_number_uq` ON `invoice_out` (`tenant_id`,`number`);--> statement-breakpoint
CREATE TABLE `payment` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`invoice_id` text NOT NULL,
	`received_on` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`receipt_no` text,
	`notes` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `payment_invoice_idx` ON `payment` (`tenant_id`,`invoice_id`);--> statement-breakpoint
CREATE TABLE `annual_target` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`year` integer NOT NULL,
	`scope` text NOT NULL,
	`scope_id` text,
	`revenue_cents` integer DEFAULT 0 NOT NULL,
	`acquisition_cents` integer DEFAULT 0 NOT NULL,
	`cash_in_cents` integer DEFAULT 0 NOT NULL,
	`margin_pct` integer,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `annual_target_year_idx` ON `annual_target` (`tenant_id`,`year`);--> statement-breakpoint
CREATE UNIQUE INDEX `annual_target_uq` ON `annual_target` (`tenant_id`,`year`,`scope`,`scope_id`);--> statement-breakpoint
CREATE TABLE `forecast_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`project_id` text NOT NULL,
	`year_month` text NOT NULL,
	`revenue_cents` integer DEFAULT 0 NOT NULL,
	`cash_in_cents` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `forecast_entry_month_idx` ON `forecast_entry` (`tenant_id`,`year_month`);--> statement-breakpoint
CREATE UNIQUE INDEX `forecast_entry_uq` ON `forecast_entry` (`tenant_id`,`project_id`,`year_month`);--> statement-breakpoint
CREATE TABLE `month_target` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`year_month` text NOT NULL,
	`scope` text NOT NULL,
	`scope_id` text,
	`revenue_cents` integer DEFAULT 0 NOT NULL,
	`acquisition_cents` integer DEFAULT 0 NOT NULL,
	`cash_in_cents` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `month_target_month_idx` ON `month_target` (`tenant_id`,`year_month`);--> statement-breakpoint
CREATE UNIQUE INDEX `month_target_uq` ON `month_target` (`tenant_id`,`year_month`,`scope`,`scope_id`);