CREATE TABLE "project_warning" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"phase_id" uuid,
	"kind" text NOT NULL,
	"detected_on" date NOT NULL,
	"resolved_on" date,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by" uuid,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "project_warning_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "project_warning_kind_ck" CHECK ("project_warning"."kind" in ('hours_reserve_negative','budget_consumed','hours_without_budget','progress_stale'))
);
--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "warn_budget_hours_pct" integer DEFAULT 80 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "warn_budget_progress_pct" integer DEFAULT 80 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "warn_progress_stale_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "traffic_yellow_pct" integer DEFAULT 80 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "traffic_red_pct" integer DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE "project_warning" ADD CONSTRAINT "project_warning_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_warning" ADD CONSTRAINT "project_warning_acknowledged_by_user_account_id_fk" FOREIGN KEY ("acknowledged_by") REFERENCES "public"."user_account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_warning" ADD CONSTRAINT "project_warning_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_warning" ADD CONSTRAINT "project_warning_phase_fk" FOREIGN KEY ("tenant_id","phase_id") REFERENCES "public"."phase"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_warning_open_idx" ON "project_warning" USING btree ("tenant_id","resolved_on");--> statement-breakpoint
ALTER TABLE "tenant_options" ADD CONSTRAINT "tenant_options_warnings_ck" CHECK ("tenant_options"."warn_budget_hours_pct" between 1 and 1000 and "tenant_options"."warn_budget_progress_pct" between 1 and 100 and "tenant_options"."warn_progress_stale_days" between 1 and 366
          and "tenant_options"."traffic_yellow_pct" between 1 and 1000 and "tenant_options"."traffic_red_pct" between "tenant_options"."traffic_yellow_pct" and 1000);