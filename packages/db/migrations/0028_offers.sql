CREATE TABLE "offer" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"calculation_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"correction_of_id" uuid,
	"number" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"outcome" text,
	"offer_date" date NOT NULL,
	"valid_until" date NOT NULL,
	"title" text NOT NULL,
	"reference" text,
	"contact_employee_id" uuid,
	"intro" text,
	"closing" text,
	"attachments" text,
	"extra_fields" jsonb,
	"print_costs" boolean DEFAULT false NOT NULL,
	"print_calc_path" boolean DEFAULT true NOT NULL,
	"print_zone" boolean DEFAULT false NOT NULL,
	"content" jsonb,
	"recipient" jsonb,
	"issuer" jsonb,
	"net_cents" bigint DEFAULT 0 NOT NULL,
	"vat_cents" bigint DEFAULT 0 NOT NULL,
	"gross_cents" bigint DEFAULT 0 NOT NULL,
	"sent_at" timestamp with time zone,
	"sent_by" uuid,
	"decided_on" date,
	"decision_note" text,
	"closed_at" timestamp with time zone,
	"locked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "offer_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "offer_version_uq" UNIQUE("tenant_id","calculation_id","version"),
	CONSTRAINT "offer_number_uq" UNIQUE("tenant_id","number"),
	CONSTRAINT "offer_status_ck" CHECK ("offer"."status" in ('draft','sent','done','closed')),
	CONSTRAINT "offer_outcome_ck" CHECK ("offer"."outcome" is null or "offer"."outcome" in ('commissioned','rejected','correction')),
	CONSTRAINT "offer_outcome_status_ck" CHECK (("offer"."status" in ('draft','sent')) = ("offer"."outcome" is null)),
	CONSTRAINT "offer_number_ck" CHECK (("offer"."status" = 'draft') = ("offer"."number" is null)),
	CONSTRAINT "offer_valid_ck" CHECK ("offer"."valid_until" >= "offer"."offer_date")
);
--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "offer_number_pattern" text DEFAULT 'AN-{JJJJ}-{NNNN}' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "offer_valid_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "offer" ADD CONSTRAINT "offer_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offer" ADD CONSTRAINT "offer_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offer" ADD CONSTRAINT "offer_calculation_fk" FOREIGN KEY ("tenant_id","calculation_id") REFERENCES "public"."fee_calculation"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offer" ADD CONSTRAINT "offer_correction_fk" FOREIGN KEY ("tenant_id","correction_of_id") REFERENCES "public"."offer"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offer" ADD CONSTRAINT "offer_contact_fk" FOREIGN KEY ("tenant_id","contact_employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "offer_project_ix" ON "offer" USING btree ("tenant_id","project_id");