CREATE TABLE "interest_base_rate" (
	"tenant_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"rate_pct" numeric(6, 3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "interest_base_rate_pk" PRIMARY KEY("tenant_id","valid_from"),
	CONSTRAINT "interest_base_rate_half_year_ck" CHECK (to_char("interest_base_rate"."valid_from", 'MM-DD') in ('01-01','07-01')),
	CONSTRAINT "interest_base_rate_range_ck" CHECK ("interest_base_rate"."rate_pct" between -10 and 20)
);
--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "vat_rate_pct" numeric(5, 2) DEFAULT '19' NOT NULL;--> statement-breakpoint
ALTER TABLE "interest_base_rate" ADD CONSTRAINT "interest_base_rate_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_vat_ck" CHECK ("project"."vat_rate_pct" between 0 and 100);