CREATE TABLE "address_duplicate_ignore" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"address_a" uuid NOT NULL,
	"address_b" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "address_duplicate_ignore_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "address_duplicate_ignore_pair_uq" UNIQUE("tenant_id","address_a","address_b"),
	CONSTRAINT "address_duplicate_ignore_order_ck" CHECK ("address_duplicate_ignore"."address_a" < "address_duplicate_ignore"."address_b")
);
--> statement-breakpoint
CREATE TABLE "saved_filter" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"name" text NOT NULL,
	"definition" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "saved_filter_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "saved_filter_name_uq" UNIQUE("tenant_id","user_id","scope","name"),
	CONSTRAINT "saved_filter_scope_ck" CHECK ("saved_filter"."scope" in ('address')),
	CONSTRAINT "saved_filter_name_ck" CHECK (length(trim("saved_filter"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "project_address_role" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"role" text NOT NULL,
	"address_id" uuid NOT NULL,
	"contact_id" uuid,
	"label" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "project_address_role_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "project_address_role_uq" UNIQUE("tenant_id","project_id","role","address_id"),
	CONSTRAINT "project_address_role_role_ck" CHECK ("project_address_role"."role" in ('invoice_recipient','site_manager','design_author','project_management','specialist_planner','other'))
);
--> statement-breakpoint
ALTER TABLE "address_duplicate_ignore" ADD CONSTRAINT "address_duplicate_ignore_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "address_duplicate_ignore" ADD CONSTRAINT "address_duplicate_ignore_a_fk" FOREIGN KEY ("tenant_id","address_a") REFERENCES "public"."address"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "address_duplicate_ignore" ADD CONSTRAINT "address_duplicate_ignore_b_fk" FOREIGN KEY ("tenant_id","address_b") REFERENCES "public"."address"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_filter" ADD CONSTRAINT "saved_filter_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_filter" ADD CONSTRAINT "saved_filter_user_id_user_account_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_address_role" ADD CONSTRAINT "project_address_role_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_address_role" ADD CONSTRAINT "project_address_role_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_address_role" ADD CONSTRAINT "project_address_role_address_fk" FOREIGN KEY ("tenant_id","address_id") REFERENCES "public"."address"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_address_role" ADD CONSTRAINT "project_address_role_contact_fk" FOREIGN KEY ("tenant_id","contact_id") REFERENCES "public"."address_contact"("tenant_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_address_role_recipient_uq" ON "project_address_role" USING btree ("tenant_id","project_id") WHERE "project_address_role"."role" = 'invoice_recipient';