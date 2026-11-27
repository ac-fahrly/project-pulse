CREATE TABLE "absence" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"absence_type_id" uuid NOT NULL,
	"date_from" date NOT NULL,
	"date_to" date NOT NULL,
	"half_day_start" boolean DEFAULT false NOT NULL,
	"half_day_end" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"comment" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "absence_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "absence_dates_ck" CHECK ("absence"."date_to" >= "absence"."date_from"),
	CONSTRAINT "absence_status_ck" CHECK ("absence"."status" in ('requested','approved','rejected','cancelled'))
);
--> statement-breakpoint
CREATE TABLE "absence_type" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"requires_approval" boolean DEFAULT true NOT NULL,
	"system_key" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "absence_type_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "absence_type_name_uq" UNIQUE("tenant_id","name"),
	CONSTRAINT "absence_type_kind_ck" CHECK ("absence_type"."kind" in ('vacation','sick','training','special_leave','overtime_compensation','child_sick'))
);
--> statement-breakpoint
CREATE TABLE "cost_booking" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"text" text NOT NULL,
	"document_no" text,
	"document_date" date NOT NULL,
	"cost_type_id" uuid NOT NULL,
	"amount_cents" bigint NOT NULL,
	"is_planned" boolean DEFAULT false NOT NULL,
	"is_imputed" boolean DEFAULT false NOT NULL,
	"mode" text DEFAULT 'once' NOT NULL,
	"interval" text DEFAULT 'once' NOT NULL,
	"period_from" date,
	"period_to" date,
	"recurrence_until" date,
	"vat_rate_pct" numeric(5, 2),
	"due_date" date,
	"source" text DEFAULT 'manual' NOT NULL,
	"import_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "cost_booking_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "cost_booking_mode_ck" CHECK ("cost_booking"."mode" in ('once','spread','recurring')),
	CONSTRAINT "cost_booking_interval_ck" CHECK ("cost_booking"."interval" in ('once','daily','weekly','monthly','quarterly','yearly')),
	CONSTRAINT "cost_booking_source_ck" CHECK ("cost_booking"."source" in ('manual','import')),
	CONSTRAINT "cost_booking_spread_ck" CHECK ("cost_booking"."mode" <> 'spread' or ("cost_booking"."period_from" is not null and "cost_booking"."period_to" is not null and "cost_booking"."period_to" >= "cost_booking"."period_from")),
	CONSTRAINT "cost_booking_recurring_ck" CHECK ("cost_booking"."mode" <> 'recurring' or ("cost_booking"."recurrence_until" is not null and "cost_booking"."recurrence_until" >= "cost_booking"."document_date"))
);
--> statement-breakpoint
CREATE TABLE "cost_booking_split" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"cost_booking_id" uuid NOT NULL,
	"org_unit_id" uuid,
	"project_id" uuid,
	"phase_id" uuid,
	"share_pct" numeric(7, 4) NOT NULL,
	CONSTRAINT "cost_booking_split_center_ck" CHECK (("cost_booking_split"."org_unit_id" is null) <> ("cost_booking_split"."project_id" is null)),
	CONSTRAINT "cost_booking_split_phase_ck" CHECK ("cost_booking_split"."phase_id" is null or "cost_booking_split"."project_id" is not null),
	CONSTRAINT "cost_booking_split_share_ck" CHECK ("cost_booking_split"."share_pct" > 0 and "cost_booking_split"."share_pct" <= 100)
);
--> statement-breakpoint
CREATE TABLE "posting" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"month" date NOT NULL,
	"date" date NOT NULL,
	"cost_type_id" uuid NOT NULL,
	"org_unit_id" uuid,
	"project_id" uuid,
	"phase_id" uuid,
	"employee_id" uuid,
	"amount_cents" bigint NOT NULL,
	"is_planned" boolean DEFAULT false NOT NULL,
	"is_imputed" boolean DEFAULT false NOT NULL,
	"source_type" text NOT NULL,
	"source_id" uuid NOT NULL,
	"component" text,
	CONSTRAINT "posting_center_ck" CHECK (("posting"."org_unit_id" is null) <> ("posting"."project_id" is null)),
	CONSTRAINT "posting_month_ck" CHECK (extract(day from "posting"."month") = 1),
	CONSTRAINT "posting_source_ck" CHECK ("posting"."source_type" in ('cost_booking','salary'))
);
--> statement-breakpoint
CREATE TABLE "time_clock" (
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"project_id" uuid NOT NULL,
	"phase_id" uuid,
	"activity_id" uuid,
	"remark" text,
	CONSTRAINT "time_clock_employee_uq" UNIQUE("tenant_id","employee_id")
);
--> statement-breakpoint
CREATE TABLE "time_entry" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"org_unit_id" uuid,
	"project_id" uuid NOT NULL,
	"phase_id" uuid,
	"activity_id" uuid,
	"start_time" time,
	"end_time" time,
	"break_minutes" integer DEFAULT 0 NOT NULL,
	"duration_minutes" integer NOT NULL,
	"is_additional_service" boolean DEFAULT false NOT NULL,
	"remark" text,
	"source" text DEFAULT 'manual' NOT NULL,
	"absence_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "time_entry_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "time_entry_source_ck" CHECK ("time_entry"."source" in ('manual','holiday','absence','monthly_total')),
	CONSTRAINT "time_entry_times_ck" CHECK (("time_entry"."start_time" is null) = ("time_entry"."end_time" is null)),
	CONSTRAINT "time_entry_duration_ck" CHECK ("time_entry"."duration_minutes" > 0 and ("time_entry"."source" = 'monthly_total' or "time_entry"."duration_minutes" <= 1440)),
	CONSTRAINT "time_entry_break_ck" CHECK ("time_entry"."break_minutes" >= 0),
	CONSTRAINT "time_entry_absence_ck" CHECK (("time_entry"."source" = 'absence') = ("time_entry"."absence_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "timesheet_event" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"timesheet_month_id" uuid NOT NULL,
	"action" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "timesheet_event_action_ck" CHECK ("timesheet_event"."action" in ('submit','approve','return','reopen'))
);
--> statement-breakpoint
CREATE TABLE "timesheet_month" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"month" date NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"submitted_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"comment" text,
	"check_snapshot" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "timesheet_month_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "timesheet_month_uq" UNIQUE("tenant_id","employee_id","month"),
	CONSTRAINT "timesheet_month_status_ck" CHECK ("timesheet_month"."status" in ('open','submitted','returned','approved','reopened')),
	CONSTRAINT "timesheet_month_first_ck" CHECK (extract(day from "timesheet_month"."month") = 1)
);
--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "break_check_level" text DEFAULT 'warn' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "work_time_check_level" text DEFAULT 'warn' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "daily_warn_minutes" integer DEFAULT 480 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "daily_max_minutes" integer DEFAULT 600 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "rest_minutes" integer DEFAULT 660 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "average_weeks" integer DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "own_entry_edit_days" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "system_kind" text;--> statement-breakpoint
ALTER TABLE "absence" ADD CONSTRAINT "absence_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absence" ADD CONSTRAINT "absence_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absence" ADD CONSTRAINT "absence_type_fk" FOREIGN KEY ("tenant_id","absence_type_id") REFERENCES "public"."absence_type"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absence_type" ADD CONSTRAINT "absence_type_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_booking" ADD CONSTRAINT "cost_booking_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_booking" ADD CONSTRAINT "cost_booking_cost_type_fk" FOREIGN KEY ("tenant_id","cost_type_id") REFERENCES "public"."cost_type"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_booking_split" ADD CONSTRAINT "cost_booking_split_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_booking_split" ADD CONSTRAINT "cost_booking_split_booking_fk" FOREIGN KEY ("tenant_id","cost_booking_id") REFERENCES "public"."cost_booking"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_booking_split" ADD CONSTRAINT "cost_booking_split_org_unit_fk" FOREIGN KEY ("tenant_id","org_unit_id") REFERENCES "public"."org_unit"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_booking_split" ADD CONSTRAINT "cost_booking_split_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_booking_split" ADD CONSTRAINT "cost_booking_split_phase_fk" FOREIGN KEY ("tenant_id","phase_id") REFERENCES "public"."phase"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting" ADD CONSTRAINT "posting_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting" ADD CONSTRAINT "posting_cost_type_fk" FOREIGN KEY ("tenant_id","cost_type_id") REFERENCES "public"."cost_type"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting" ADD CONSTRAINT "posting_org_unit_fk" FOREIGN KEY ("tenant_id","org_unit_id") REFERENCES "public"."org_unit"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting" ADD CONSTRAINT "posting_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting" ADD CONSTRAINT "posting_phase_fk" FOREIGN KEY ("tenant_id","phase_id") REFERENCES "public"."phase"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting" ADD CONSTRAINT "posting_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_clock" ADD CONSTRAINT "time_clock_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_clock" ADD CONSTRAINT "time_clock_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_clock" ADD CONSTRAINT "time_clock_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entry" ADD CONSTRAINT "time_entry_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entry" ADD CONSTRAINT "time_entry_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entry" ADD CONSTRAINT "time_entry_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entry" ADD CONSTRAINT "time_entry_phase_fk" FOREIGN KEY ("tenant_id","phase_id") REFERENCES "public"."phase"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entry" ADD CONSTRAINT "time_entry_activity_fk" FOREIGN KEY ("tenant_id","activity_id") REFERENCES "public"."activity"("tenant_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entry" ADD CONSTRAINT "time_entry_org_unit_fk" FOREIGN KEY ("tenant_id","org_unit_id") REFERENCES "public"."org_unit"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entry" ADD CONSTRAINT "time_entry_absence_fk" FOREIGN KEY ("tenant_id","absence_id") REFERENCES "public"."absence"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timesheet_event" ADD CONSTRAINT "timesheet_event_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timesheet_event" ADD CONSTRAINT "timesheet_event_month_fk" FOREIGN KEY ("tenant_id","timesheet_month_id") REFERENCES "public"."timesheet_month"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timesheet_month" ADD CONSTRAINT "timesheet_month_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timesheet_month" ADD CONSTRAINT "timesheet_month_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "absence_employee_idx" ON "absence" USING btree ("tenant_id","employee_id","date_from");--> statement-breakpoint
CREATE INDEX "cost_booking_date_idx" ON "cost_booking" USING btree ("tenant_id","document_date");--> statement-breakpoint
CREATE INDEX "posting_month_idx" ON "posting" USING btree ("tenant_id","month");--> statement-breakpoint
CREATE INDEX "posting_source_idx" ON "posting" USING btree ("tenant_id","source_type","source_id");--> statement-breakpoint
CREATE INDEX "posting_project_idx" ON "posting" USING btree ("tenant_id","project_id");--> statement-breakpoint
CREATE INDEX "time_entry_employee_date_idx" ON "time_entry" USING btree ("tenant_id","employee_id","date");--> statement-breakpoint
CREATE INDEX "time_entry_project_idx" ON "time_entry" USING btree ("tenant_id","project_id","phase_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_system_kind_uq" ON "project" USING btree ("tenant_id","system_kind") WHERE "project"."system_kind" is not null;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_system_kind_ck" CHECK ("project"."system_kind" is null or "project"."system_kind" in ('general_time','overtime_compensation','child_sick'));