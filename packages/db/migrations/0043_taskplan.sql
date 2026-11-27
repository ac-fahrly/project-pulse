CREATE TABLE "task_plan_item" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"week" date NOT NULL,
	"origin_week" date NOT NULL,
	"text" text NOT NULL,
	"project_id" uuid,
	"phase_id" uuid,
	"progress_pct" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"previous_pct" integer,
	"sort" integer DEFAULT 0 NOT NULL,
	"carried_count" integer DEFAULT 0 NOT NULL,
	"submitted_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"decision_comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "task_plan_item_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "task_plan_item_week_ck" CHECK (extract(isodow from "task_plan_item"."week") = 1 and extract(isodow from "task_plan_item"."origin_week") = 1),
	CONSTRAINT "task_plan_item_text_ck" CHECK (length(trim("task_plan_item"."text")) between 1 and 500),
	CONSTRAINT "task_plan_item_pct_ck" CHECK ("task_plan_item"."progress_pct" between 0 and 100 and ("task_plan_item"."previous_pct" is null or "task_plan_item"."previous_pct" between 0 and 100)),
	CONSTRAINT "task_plan_item_status_ck" CHECK ("task_plan_item"."status" in ('open','submitted','approved')),
	CONSTRAINT "task_plan_item_submitted_ck" CHECK (("task_plan_item"."status" = 'open') or "task_plan_item"."progress_pct" = 100),
	CONSTRAINT "task_plan_item_phase_ck" CHECK ("task_plan_item"."phase_id" is null or "task_plan_item"."project_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "task_plan_note" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"task_id" uuid,
	"project_id" uuid,
	"team_id" uuid,
	"week" date NOT NULL,
	"kind" text NOT NULL,
	"task_text" text NOT NULL,
	"progress_pct" integer NOT NULL,
	"comment" text,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by" uuid,
	"acknowledge_comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "task_plan_note_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "task_plan_note_kind_ck" CHECK ("task_plan_note"."kind" in ('missed','rejected'))
);
--> statement-breakpoint
ALTER TABLE "task_plan_item" ADD CONSTRAINT "task_plan_item_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_plan_item" ADD CONSTRAINT "task_plan_item_decided_by_user_account_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user_account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_plan_item" ADD CONSTRAINT "task_plan_item_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_plan_item" ADD CONSTRAINT "task_plan_item_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_plan_item" ADD CONSTRAINT "task_plan_item_phase_fk" FOREIGN KEY ("tenant_id","phase_id") REFERENCES "public"."phase"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_plan_note" ADD CONSTRAINT "task_plan_note_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_plan_note" ADD CONSTRAINT "task_plan_note_acknowledged_by_user_account_id_fk" FOREIGN KEY ("acknowledged_by") REFERENCES "public"."user_account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_plan_note" ADD CONSTRAINT "task_plan_note_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_plan_note" ADD CONSTRAINT "task_plan_note_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_plan_note" ADD CONSTRAINT "task_plan_note_team_fk" FOREIGN KEY ("tenant_id","team_id") REFERENCES "public"."team"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_plan_item_week_idx" ON "task_plan_item" USING btree ("tenant_id","week","employee_id");--> statement-breakpoint
CREATE INDEX "task_plan_item_project_idx" ON "task_plan_item" USING btree ("tenant_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "task_plan_note_missed_uq" ON "task_plan_note" USING btree ("tenant_id","task_id","week") WHERE "task_plan_note"."kind" = 'missed';--> statement-breakpoint
CREATE INDEX "task_plan_note_team_idx" ON "task_plan_note" USING btree ("tenant_id","team_id","week");