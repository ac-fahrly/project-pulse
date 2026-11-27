CREATE TABLE "cost_estimate" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"date" date NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "cost_estimate_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "cost_estimate_stage_uq" UNIQUE("tenant_id","project_id","stage"),
	CONSTRAINT "cost_estimate_stage_ck" CHECK ("cost_estimate"."stage" in ('estimate','calculation','tender','final'))
);
--> statement-breakpoint
CREATE TABLE "cost_estimate_line" (
	"tenant_id" uuid NOT NULL,
	"estimate_id" uuid NOT NULL,
	"code" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	CONSTRAINT "cost_estimate_line_pk" PRIMARY KEY("tenant_id","estimate_id","code"),
	CONSTRAINT "cost_estimate_line_code_ck" CHECK ("cost_estimate_line"."code" ~ '^[1-8][0-9]{2}$'),
	CONSTRAINT "cost_estimate_line_amount_ck" CHECK ("cost_estimate_line"."amount_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "fee_calculation" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"basis" text DEFAULT 'hoai2021' NOT NULL,
	"vat_rate_pct" numeric(5, 2) DEFAULT '19' NOT NULL,
	"retention_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"mapping_mode" text DEFAULT 'none' NOT NULL,
	"distribute_surcharges" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "fee_calculation_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "fee_calculation_basis_ck" CHECK ("fee_calculation"."basis" in ('hoai2021','free')),
	CONSTRAINT "fee_calculation_mapping_ck" CHECK ("fee_calculation"."mapping_mode" in ('none','auto')),
	CONSTRAINT "fee_calculation_pct_ck" CHECK ("fee_calculation"."vat_rate_pct" between 0 and 100 and "fee_calculation"."retention_pct" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "fee_position" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"calculation_id" uuid NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"kind" text NOT NULL,
	"label" text,
	"profile_key" text,
	"basis" numeric(16, 2),
	"basis_source" text DEFAULT 'manual' NOT NULL,
	"zone" integer,
	"rate_pct" numeric(6, 2),
	"phases" jsonb,
	"surcharge_pct" numeric(6, 2),
	"adjust_pct" numeric(6, 2),
	"amount_cents" bigint,
	"hours" numeric(10, 2),
	"rate_cents" bigint,
	"pct_of_fee" numeric(6, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "fee_position_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "fee_position_kind_ck" CHECK ("fee_position"."kind" in ('hoai','flat','special','time','additional')),
	CONSTRAINT "fee_position_source_ck" CHECK ("fee_position"."basis_source" in ('manual','cost_estimate')),
	CONSTRAINT "fee_position_hoai_ck" CHECK ("fee_position"."kind" <> 'hoai' or ("fee_position"."profile_key" is not null and "fee_position"."basis" is not null and "fee_position"."zone" between 1 and 5 and "fee_position"."rate_pct" between 0 and 100))
);
--> statement-breakpoint
ALTER TABLE "project_warning" DROP CONSTRAINT "project_warning_kind_ck";--> statement-breakpoint
ALTER TABLE "phase" ADD COLUMN "fee_key" text;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "retention_pct" numeric(5, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "retention_cents" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cost_estimate" ADD CONSTRAINT "cost_estimate_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_estimate" ADD CONSTRAINT "cost_estimate_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_estimate_line" ADD CONSTRAINT "cost_estimate_line_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_estimate_line" ADD CONSTRAINT "cost_estimate_line_estimate_fk" FOREIGN KEY ("tenant_id","estimate_id") REFERENCES "public"."cost_estimate"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD CONSTRAINT "fee_calculation_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD CONSTRAINT "fee_calculation_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_position" ADD CONSTRAINT "fee_position_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_position" ADD CONSTRAINT "fee_position_calculation_fk" FOREIGN KEY ("tenant_id","calculation_id") REFERENCES "public"."fee_calculation"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fee_position_calc_idx" ON "fee_position" USING btree ("tenant_id","calculation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "phase_fee_key_uq" ON "phase" USING btree ("tenant_id","project_id","fee_key") WHERE "phase"."fee_key" is not null;--> statement-breakpoint
ALTER TABLE "project_warning" ADD CONSTRAINT "project_warning_kind_ck" CHECK ("project_warning"."kind" in ('hours_reserve_negative','budget_consumed','hours_without_budget','progress_stale','forecast_missing','billable_not_invoiced','invoice_overdue','performance_missing'));