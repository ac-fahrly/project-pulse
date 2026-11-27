CREATE TABLE "order_intake" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"date" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	"kind" text NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "order_intake_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "order_intake_kind_ck" CHECK ("order_intake"."kind" in ('commission','addendum'))
);
--> statement-breakpoint
CREATE TABLE "order_intake_line" (
	"tenant_id" uuid NOT NULL,
	"order_intake_id" uuid NOT NULL,
	"phase_id" uuid NOT NULL,
	"amount_cents" bigint NOT NULL,
	CONSTRAINT "order_intake_line_pk" PRIMARY KEY("tenant_id","order_intake_id","phase_id")
);
--> statement-breakpoint
CREATE TABLE "personal_project_filter" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	CONSTRAINT "personal_project_filter_pk" PRIMARY KEY("tenant_id","user_id","project_id")
);
--> statement-breakpoint
CREATE TABLE "phase" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"parent_id" uuid,
	"sort" integer DEFAULT 0 NOT NULL,
	"code" text,
	"name" text NOT NULL,
	"active_mode" text DEFAULT 'all' NOT NULL,
	"in_planning" boolean DEFAULT true NOT NULL,
	"fee_source" text DEFAULT 'manual' NOT NULL,
	"agreed_fee_cents" bigint DEFAULT 0 NOT NULL,
	"progress_weight" numeric(9, 4),
	"subcontractor_cents" bigint DEFAULT 0 NOT NULL,
	"other_external_cents" bigint DEFAULT 0 NOT NULL,
	"margin_cents" bigint,
	"budget_rate_cents" bigint,
	"budget_rate_date" date,
	"budget_team_leader_id" uuid,
	"plan_minutes" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "phase_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "phase_active_mode_ck" CHECK ("phase"."active_mode" in ('locked','time_only','costs_revenue_only','all')),
	CONSTRAINT "phase_fee_source_ck" CHECK ("phase"."fee_source" in ('manual','fee_calc')),
	CONSTRAINT "phase_amounts_ck" CHECK ("phase"."subcontractor_cents" >= 0 and "phase"."other_external_cents" >= 0 and "phase"."plan_minutes" >= 0),
	CONSTRAINT "phase_not_own_parent_ck" CHECK ("phase"."parent_id" is distinct from "phase"."id")
);
--> statement-breakpoint
CREATE TABLE "phase_marker" (
	"tenant_id" uuid NOT NULL,
	"phase_id" uuid NOT NULL,
	"marker_id" uuid NOT NULL,
	CONSTRAINT "phase_marker_pk" PRIMARY KEY("tenant_id","phase_id","marker_id")
);
--> statement-breakpoint
CREATE TABLE "phase_template" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "phase_template_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "phase_template_name_uq" UNIQUE("tenant_id","name")
);
--> statement-breakpoint
CREATE TABLE "phase_template_item" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"parent_item_id" uuid,
	"sort" integer DEFAULT 0 NOT NULL,
	"code" text,
	"name" text NOT NULL,
	"fee_share_pct" numeric(7, 4),
	CONSTRAINT "phase_template_item_tenant_id_uq" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "progress_entry" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"phase_id" uuid,
	"date" date NOT NULL,
	"progress_pct" numeric(7, 4) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "progress_entry_pct_ck" CHECK ("progress_entry"."progress_pct" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "project" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"number" text NOT NULL,
	"name" text NOT NULL,
	"construction_project" text,
	"start_date" date,
	"end_date" date,
	"contract_type" text,
	"folder_url" text,
	"site_street" text,
	"site_postal_code" text,
	"site_city" text,
	"site_country" text,
	"client_address_id" uuid,
	"client_contact_id" uuid,
	"salutation_override" text,
	"photo" text,
	"is_overhead_project" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'offer_preparation' NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"progress_mode" text DEFAULT 'phase_fee_weighted' NOT NULL,
	"time_booking_rule" text DEFAULT 'project_and_phase' NOT NULL,
	"remark_required" boolean DEFAULT false NOT NULL,
	"profit_margin_pct" numeric(5, 2) NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "project_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "project_number_uq" UNIQUE("tenant_id","number"),
	CONSTRAINT "project_status_ck" CHECK ("project"."status" in ('offer_preparation','offer_submitted','rejected','commissioned','in_progress','paused','warranty','completed','other')),
	CONSTRAINT "project_priority_ck" CHECK ("project"."priority" in ('low','normal','high')),
	CONSTRAINT "project_progress_mode_ck" CHECK ("project"."progress_mode" in ('phase_fee_weighted','phase_custom_weighted','total')),
	CONSTRAINT "project_booking_rule_ck" CHECK ("project"."time_booking_rule" in ('project_and_phase','phase_required','locked')),
	CONSTRAINT "project_margin_ck" CHECK ("project"."profit_margin_pct" between 0 and 100),
	CONSTRAINT "project_dates_ck" CHECK ("project"."end_date" is null or "project"."start_date" is null or "project"."end_date" >= "project"."start_date"),
	CONSTRAINT "project_photo_size_ck" CHECK ("project"."photo" is null or length("project"."photo") <= 400000)
);
--> statement-breakpoint
CREATE TABLE "project_manager_assignment" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "project_manager_from_uq" UNIQUE("tenant_id","project_id","valid_from")
);
--> statement-breakpoint
CREATE TABLE "project_marker" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"marker_id" uuid NOT NULL,
	CONSTRAINT "project_marker_pk" PRIMARY KEY("tenant_id","project_id","marker_id")
);
--> statement-breakpoint
CREATE TABLE "project_measure" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"measure_key" text NOT NULL,
	"value" numeric(14, 2) NOT NULL,
	CONSTRAINT "project_measure_pk" PRIMARY KEY("tenant_id","project_id","measure_key")
);
--> statement-breakpoint
CREATE TABLE "project_status_history" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"status" text NOT NULL,
	"effective_date" date NOT NULL,
	"rejection_reason" text,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "project_status_history_reason_ck" CHECK ("project_status_history"."rejection_reason" is null or "project_status_history"."rejection_reason" in ('price','deadline','capacity','competitor','other'))
);
--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "margin_pct" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "default_margin_pct" numeric(5, 2) DEFAULT '20' NOT NULL;--> statement-breakpoint
ALTER TABLE "order_intake" ADD CONSTRAINT "order_intake_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_intake" ADD CONSTRAINT "order_intake_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_intake_line" ADD CONSTRAINT "order_intake_line_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_intake_line" ADD CONSTRAINT "order_intake_line_intake_fk" FOREIGN KEY ("tenant_id","order_intake_id") REFERENCES "public"."order_intake"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_intake_line" ADD CONSTRAINT "order_intake_line_phase_fk" FOREIGN KEY ("tenant_id","phase_id") REFERENCES "public"."phase"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_project_filter" ADD CONSTRAINT "personal_project_filter_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_project_filter" ADD CONSTRAINT "personal_project_filter_user_id_user_account_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_project_filter" ADD CONSTRAINT "personal_project_filter_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phase" ADD CONSTRAINT "phase_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phase" ADD CONSTRAINT "phase_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phase" ADD CONSTRAINT "phase_parent_fk" FOREIGN KEY ("tenant_id","parent_id") REFERENCES "public"."phase"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phase" ADD CONSTRAINT "phase_budget_leader_fk" FOREIGN KEY ("tenant_id","budget_team_leader_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phase_marker" ADD CONSTRAINT "phase_marker_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phase_marker" ADD CONSTRAINT "phase_marker_phase_fk" FOREIGN KEY ("tenant_id","phase_id") REFERENCES "public"."phase"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phase_marker" ADD CONSTRAINT "phase_marker_marker_fk" FOREIGN KEY ("tenant_id","marker_id") REFERENCES "public"."marker"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phase_template" ADD CONSTRAINT "phase_template_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phase_template_item" ADD CONSTRAINT "phase_template_item_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phase_template_item" ADD CONSTRAINT "phase_template_item_template_fk" FOREIGN KEY ("tenant_id","template_id") REFERENCES "public"."phase_template"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phase_template_item" ADD CONSTRAINT "phase_template_item_parent_fk" FOREIGN KEY ("tenant_id","parent_item_id") REFERENCES "public"."phase_template_item"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "progress_entry" ADD CONSTRAINT "progress_entry_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "progress_entry" ADD CONSTRAINT "progress_entry_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "progress_entry" ADD CONSTRAINT "progress_entry_phase_fk" FOREIGN KEY ("tenant_id","phase_id") REFERENCES "public"."phase"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_client_fk" FOREIGN KEY ("tenant_id","client_address_id") REFERENCES "public"."address"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_contact_fk" FOREIGN KEY ("tenant_id","client_contact_id") REFERENCES "public"."address_contact"("tenant_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_manager_assignment" ADD CONSTRAINT "project_manager_assignment_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_manager_assignment" ADD CONSTRAINT "project_manager_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_manager_assignment" ADD CONSTRAINT "project_manager_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_marker" ADD CONSTRAINT "project_marker_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_marker" ADD CONSTRAINT "project_marker_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_marker" ADD CONSTRAINT "project_marker_marker_fk" FOREIGN KEY ("tenant_id","marker_id") REFERENCES "public"."marker"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_measure" ADD CONSTRAINT "project_measure_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_measure" ADD CONSTRAINT "project_measure_measure_key_measure_type_template_key_fk" FOREIGN KEY ("measure_key") REFERENCES "public"."measure_type_template"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_measure" ADD CONSTRAINT "project_measure_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_status_history" ADD CONSTRAINT "project_status_history_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_status_history" ADD CONSTRAINT "project_status_history_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_intake_date_idx" ON "order_intake" USING btree ("tenant_id","date");--> statement-breakpoint
CREATE INDEX "phase_project_idx" ON "phase" USING btree ("tenant_id","project_id");--> statement-breakpoint
CREATE INDEX "progress_entry_idx" ON "progress_entry" USING btree ("tenant_id","project_id","date");--> statement-breakpoint
CREATE INDEX "project_manager_employee_idx" ON "project_manager_assignment" USING btree ("tenant_id","employee_id");--> statement-breakpoint
CREATE INDEX "project_status_history_idx" ON "project_status_history" USING btree ("tenant_id","project_id","effective_date");