CREATE TABLE "forecast_line" (
	"tenant_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"month" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	CONSTRAINT "forecast_line_pk" PRIMARY KEY("tenant_id","version_id","month"),
	CONSTRAINT "forecast_line_month_ck" CHECK (extract(day from "forecast_line"."month") = 1),
	CONSTRAINT "forecast_line_amount_ck" CHECK ("forecast_line"."amount_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "forecast_version" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"created_on" date NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "forecast_version_tenant_id_uq" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "offer_tracking" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"probability_pct" numeric(5, 2),
	"follow_up_date" date,
	"responsible_employee_id" uuid,
	"expected_decision_month" date,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "offer_tracking_pk" PRIMARY KEY("tenant_id","project_id"),
	CONSTRAINT "offer_tracking_probability_ck" CHECK ("offer_tracking"."probability_pct" is null or "offer_tracking"."probability_pct" between 0 and 100),
	CONSTRAINT "offer_tracking_month_ck" CHECK ("offer_tracking"."expected_decision_month" is null or extract(day from "offer_tracking"."expected_decision_month") = 1)
);
--> statement-breakpoint
CREATE TABLE "target_adjustment_log" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"month" date NOT NULL,
	"kpi" text NOT NULL,
	"cause" text NOT NULL,
	"employee_id" uuid,
	"target_set_id" uuid,
	"old_fte" numeric(10, 4),
	"new_fte" numeric(10, 4) NOT NULL,
	"old_amount_cents" bigint,
	"new_amount_cents" bigint NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "target_adjustment_log_cause_ck" CHECK ("target_adjustment_log"."cause" in ('entry','exit','team_change','work_time','overhead','target_version','initial'))
);
--> statement-breakpoint
CREATE TABLE "target_per_fte" (
	"tenant_id" uuid NOT NULL,
	"target_set_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"kpi" text NOT NULL,
	"amount_per_fte_cents" bigint NOT NULL,
	"proposal_cents" bigint,
	CONSTRAINT "target_per_fte_pk" PRIMARY KEY("tenant_id","target_set_id","team_id","kpi"),
	CONSTRAINT "target_per_fte_kpi_ck" CHECK ("target_per_fte"."kpi" in ('revenue','payments','order_intake')),
	CONSTRAINT "target_per_fte_amount_ck" CHECK ("target_per_fte"."amount_per_fte_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "target_set" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"version_no" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"valid_from" date NOT NULL,
	"reason" text,
	"released_at" timestamp with time zone,
	"released_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "target_set_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "target_set_version_uq" UNIQUE("tenant_id","year","version_no"),
	CONSTRAINT "target_set_status_ck" CHECK ("target_set"."status" in ('draft','released')),
	CONSTRAINT "target_set_year_ck" CHECK ("target_set"."year" between 2000 and 2100),
	CONSTRAINT "target_set_valid_from_ck" CHECK (extract(day from "target_set"."valid_from") = 1 and extract(year from "target_set"."valid_from") = "target_set"."year"),
	CONSTRAINT "target_set_reason_ck" CHECK ("target_set"."status" = 'draft' or "target_set"."version_no" = 1 or "target_set"."reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "team_month_target" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"month" date NOT NULL,
	"kpi" text NOT NULL,
	"target_set_id" uuid NOT NULL,
	"target_fte" numeric(10, 4) NOT NULL,
	"amount_cents" bigint NOT NULL,
	"composition" jsonb NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_month_target_uq" UNIQUE("tenant_id","team_id","month","kpi"),
	CONSTRAINT "team_month_target_month_ck" CHECK (extract(day from "team_month_target"."month") = 1),
	CONSTRAINT "team_month_target_kpi_ck" CHECK ("team_month_target"."kpi" in ('revenue','payments','order_intake'))
);
--> statement-breakpoint
ALTER TABLE "project_warning" DROP CONSTRAINT "project_warning_kind_ck";--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "target_green_pct" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "target_red_pct" integer DEFAULT -10 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "offer_prob_preparation" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "offer_prob_submitted" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "forecast_line" ADD CONSTRAINT "forecast_line_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_line" ADD CONSTRAINT "forecast_line_version_fk" FOREIGN KEY ("tenant_id","version_id") REFERENCES "public"."forecast_version"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_version" ADD CONSTRAINT "forecast_version_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_version" ADD CONSTRAINT "forecast_version_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offer_tracking" ADD CONSTRAINT "offer_tracking_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offer_tracking" ADD CONSTRAINT "offer_tracking_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offer_tracking" ADD CONSTRAINT "offer_tracking_employee_fk" FOREIGN KEY ("tenant_id","responsible_employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_adjustment_log" ADD CONSTRAINT "target_adjustment_log_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_adjustment_log" ADD CONSTRAINT "target_adjustment_log_team_fk" FOREIGN KEY ("tenant_id","team_id") REFERENCES "public"."team"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_adjustment_log" ADD CONSTRAINT "target_adjustment_log_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_per_fte" ADD CONSTRAINT "target_per_fte_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_per_fte" ADD CONSTRAINT "target_per_fte_set_fk" FOREIGN KEY ("tenant_id","target_set_id") REFERENCES "public"."target_set"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_per_fte" ADD CONSTRAINT "target_per_fte_team_fk" FOREIGN KEY ("tenant_id","team_id") REFERENCES "public"."team"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_set" ADD CONSTRAINT "target_set_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_set" ADD CONSTRAINT "target_set_released_by_user_account_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."user_account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_month_target" ADD CONSTRAINT "team_month_target_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_month_target" ADD CONSTRAINT "team_month_target_team_fk" FOREIGN KEY ("tenant_id","team_id") REFERENCES "public"."team"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_month_target" ADD CONSTRAINT "team_month_target_set_fk" FOREIGN KEY ("tenant_id","target_set_id") REFERENCES "public"."target_set"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "forecast_version_project_idx" ON "forecast_version" USING btree ("tenant_id","project_id","created_on");--> statement-breakpoint
CREATE INDEX "target_adjustment_log_idx" ON "target_adjustment_log" USING btree ("tenant_id","month");--> statement-breakpoint
CREATE UNIQUE INDEX "target_set_one_draft_uq" ON "target_set" USING btree ("tenant_id","year") WHERE "target_set"."status" = 'draft';--> statement-breakpoint
ALTER TABLE "tenant_options" ADD CONSTRAINT "tenant_options_targets_ck" CHECK ("tenant_options"."target_red_pct" <= "tenant_options"."target_green_pct" and "tenant_options"."target_green_pct" between -100 and 100 and "tenant_options"."target_red_pct" between -100 and 100
          and "tenant_options"."offer_prob_preparation" between 0 and 100 and "tenant_options"."offer_prob_submitted" between 0 and 100);--> statement-breakpoint
ALTER TABLE "project_warning" ADD CONSTRAINT "project_warning_kind_ck" CHECK ("project_warning"."kind" in ('hours_reserve_negative','budget_consumed','hours_without_budget','progress_stale','forecast_missing'));