CREATE TABLE "travel_item" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"report_id" uuid NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"date" date NOT NULL,
	"kind" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"project_id" uuid,
	"phase_id" uuid,
	"org_unit_id" uuid,
	"vehicle_id" uuid,
	"km_start" integer,
	"km_end" integer,
	"km" integer,
	"quantity" numeric(12, 3),
	"unit_price_cents" bigint,
	"amount_cents" bigint DEFAULT 0 NOT NULL,
	"vat_rate_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"breakfast" boolean DEFAULT false NOT NULL,
	"lunch" boolean DEFAULT false NOT NULL,
	"dinner" boolean DEFAULT false NOT NULL,
	"overnight_flat" boolean DEFAULT false NOT NULL,
	"billable" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "travel_item_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "travel_item_kind_ck" CHECK ("travel_item"."kind" in ('km','ticket','hotel','per_diem','flat','quantity')),
	CONSTRAINT "travel_item_center_ck" CHECK (not ("travel_item"."project_id" is not null and "travel_item"."org_unit_id" is not null) and ("travel_item"."phase_id" is null or "travel_item"."project_id" is not null)),
	CONSTRAINT "travel_item_km_ck" CHECK ("travel_item"."kind" <> 'km' or ("travel_item"."vehicle_id" is not null and "travel_item"."km" is not null and "travel_item"."km" >= 0)),
	CONSTRAINT "travel_item_amount_ck" CHECK ("travel_item"."amount_cents" >= 0),
	CONSTRAINT "travel_item_vat_ck" CHECK ("travel_item"."vat_rate_pct" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "travel_rate" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"country" text NOT NULL,
	"valid_from" date NOT NULL,
	"full_day_cents" integer NOT NULL,
	"partial_day_cents" integer NOT NULL,
	"overnight_cents" integer DEFAULT 0 NOT NULL,
	"checked" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "travel_rate_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "travel_rate_uq" UNIQUE("tenant_id","country","valid_from"),
	CONSTRAINT "travel_rate_country_ck" CHECK ("travel_rate"."country" ~ '^[A-Z]{2}$'),
	CONSTRAINT "travel_rate_amounts_ck" CHECK ("travel_rate"."full_day_cents" >= 0 and "travel_rate"."partial_day_cents" >= 0 and "travel_rate"."overnight_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "travel_report" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" text DEFAULT 'trip' NOT NULL,
	"title" text NOT NULL,
	"month" date,
	"departure_at" timestamp,
	"return_at" timestamp,
	"country" text DEFAULT 'DE' NOT NULL,
	"destination" text,
	"project_id" uuid,
	"phase_id" uuid,
	"org_unit_id" uuid,
	"status" text DEFAULT 'draft' NOT NULL,
	"submitted_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	"return_comment" text,
	"reimbursed_at" timestamp with time zone,
	"reimbursed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "travel_report_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "travel_report_kind_ck" CHECK ("travel_report"."kind" in ('trip','month')),
	CONSTRAINT "travel_report_status_ck" CHECK ("travel_report"."status" in ('draft','submitted','approved','reimbursed')),
	CONSTRAINT "travel_report_trip_ck" CHECK ("travel_report"."kind" <> 'trip' or ("travel_report"."departure_at" is not null and "travel_report"."return_at" is not null and "travel_report"."return_at" > "travel_report"."departure_at")),
	CONSTRAINT "travel_report_month_ck" CHECK ("travel_report"."kind" <> 'month' or ("travel_report"."month" is not null and extract(day from "travel_report"."month") = 1)),
	CONSTRAINT "travel_report_country_ck" CHECK ("travel_report"."country" ~ '^[A-Z]{2}$'),
	CONSTRAINT "travel_report_center_ck" CHECK (not ("travel_report"."project_id" is not null and "travel_report"."org_unit_id" is not null) and ("travel_report"."phase_id" is null or "travel_report"."project_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "vehicle" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"plate" text,
	"kind" text DEFAULT 'private' NOT NULL,
	"employee_id" uuid,
	"km_rate_cents" integer DEFAULT 30 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "vehicle_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "vehicle_kind_ck" CHECK ("vehicle"."kind" in ('private','company')),
	CONSTRAINT "vehicle_rate_ck" CHECK ("vehicle"."km_rate_cents" between 0 and 1000),
	CONSTRAINT "vehicle_name_ck" CHECK (length(trim("vehicle"."name")) > 0)
);
--> statement-breakpoint
ALTER TABLE "posting" DROP CONSTRAINT "posting_source_ck";--> statement-breakpoint
ALTER TABLE "document" DROP CONSTRAINT "document_owner_ck";--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "travel_cost_types" jsonb;--> statement-breakpoint
ALTER TABLE "travel_item" ADD CONSTRAINT "travel_item_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_item" ADD CONSTRAINT "travel_item_report_fk" FOREIGN KEY ("tenant_id","report_id") REFERENCES "public"."travel_report"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_item" ADD CONSTRAINT "travel_item_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_item" ADD CONSTRAINT "travel_item_phase_fk" FOREIGN KEY ("tenant_id","phase_id") REFERENCES "public"."phase"("tenant_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_item" ADD CONSTRAINT "travel_item_org_unit_fk" FOREIGN KEY ("tenant_id","org_unit_id") REFERENCES "public"."org_unit"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_item" ADD CONSTRAINT "travel_item_vehicle_fk" FOREIGN KEY ("tenant_id","vehicle_id") REFERENCES "public"."vehicle"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_rate" ADD CONSTRAINT "travel_rate_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_report" ADD CONSTRAINT "travel_report_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_report" ADD CONSTRAINT "travel_report_approved_by_user_account_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_report" ADD CONSTRAINT "travel_report_reimbursed_by_user_account_id_fk" FOREIGN KEY ("reimbursed_by") REFERENCES "public"."user_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_report" ADD CONSTRAINT "travel_report_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_report" ADD CONSTRAINT "travel_report_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_report" ADD CONSTRAINT "travel_report_phase_fk" FOREIGN KEY ("tenant_id","phase_id") REFERENCES "public"."phase"("tenant_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_report" ADD CONSTRAINT "travel_report_org_unit_fk" FOREIGN KEY ("tenant_id","org_unit_id") REFERENCES "public"."org_unit"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle" ADD CONSTRAINT "vehicle_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle" ADD CONSTRAINT "vehicle_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "travel_item_report_idx" ON "travel_item" USING btree ("tenant_id","report_id");--> statement-breakpoint
CREATE INDEX "travel_report_employee_idx" ON "travel_report" USING btree ("tenant_id","employee_id");--> statement-breakpoint
ALTER TABLE "posting" ADD CONSTRAINT "posting_source_ck" CHECK ("posting"."source_type" in ('cost_booking','salary','invoice','incoming_invoice','travel'));--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_owner_ck" CHECK ("document"."owner_type" in ('subcontract_order','incoming_invoice','travel_item'));