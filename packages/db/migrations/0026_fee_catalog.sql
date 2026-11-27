CREATE TABLE "fee_catalog_override" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "fee_catalog_override_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "fee_catalog_override_key_uq" UNIQUE("tenant_id","kind","key"),
	CONSTRAINT "fee_catalog_override_kind_ck" CHECK ("fee_catalog_override"."kind" in ('table','rift','teilleistungen'))
);
--> statement-breakpoint
CREATE TABLE "fee_rule_profile" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"rule_set_id" uuid NOT NULL,
	"key" text NOT NULL,
	"section" text NOT NULL,
	"name" text NOT NULL,
	"unit" text DEFAULT 'eur' NOT NULL,
	"unit_label" text,
	"zones" integer DEFAULT 3 NOT NULL,
	"cost_kgs" jsonb,
	"phases" jsonb NOT NULL,
	"rows" jsonb NOT NULL,
	"unchecked" boolean DEFAULT false NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "fee_rule_profile_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "fee_rule_profile_key_uq" UNIQUE("tenant_id","key"),
	CONSTRAINT "fee_rule_profile_unit_ck" CHECK ("fee_rule_profile"."unit" in ('eur','ha','ve')),
	CONSTRAINT "fee_rule_profile_zones_ck" CHECK ("fee_rule_profile"."zones" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "fee_rule_set" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"builtin_key" text,
	"name" text NOT NULL,
	"note" text,
	"hoai_profile" text,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "fee_rule_set_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "fee_rule_set_builtin_uq" UNIQUE("tenant_id","builtin_key")
);
--> statement-breakpoint
CREATE TABLE "fee_text_template" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"parent_id" uuid,
	"category" text NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"detail_text" text,
	"calc" text DEFAULT 'flat' NOT NULL,
	"pct" numeric(9, 4),
	"pct_basis" text,
	"qty" numeric(14, 3),
	"unit" text,
	"unit_price_cents" bigint,
	"amount_cents" bigint,
	"profile_keys" jsonb,
	"lps" jsonb,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "fee_text_template_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "fee_text_template_kind_ck" CHECK ("fee_text_template"."kind" in ('special','surcharge','deduction','additional','flat','time','special_total')),
	CONSTRAINT "fee_text_template_calc_ck" CHECK ("fee_text_template"."calc" in ('pct','qty','flat'))
);
--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD COLUMN "catalog_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "fee_catalog_override" ADD CONSTRAINT "fee_catalog_override_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_rule_profile" ADD CONSTRAINT "fee_rule_profile_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_rule_profile" ADD CONSTRAINT "fee_rule_profile_rule_set_fk" FOREIGN KEY ("tenant_id","rule_set_id") REFERENCES "public"."fee_rule_set"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_rule_set" ADD CONSTRAINT "fee_rule_set_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_text_template" ADD CONSTRAINT "fee_text_template_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_text_template" ADD CONSTRAINT "fee_text_template_parent_fk" FOREIGN KEY ("tenant_id","parent_id") REFERENCES "public"."fee_text_template"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fee_text_template_category_ix" ON "fee_text_template" USING btree ("tenant_id","category");