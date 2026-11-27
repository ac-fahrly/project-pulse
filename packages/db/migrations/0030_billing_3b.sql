CREATE TABLE "invoice_write_off" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"date" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "invoice_write_off_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "invoice_write_off_amount_ck" CHECK ("invoice_write_off"."amount_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "pass_through_item" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"addendum_id" uuid,
	"date" date NOT NULL,
	"description" text NOT NULL,
	"receipt_no" text,
	"amount_cents" bigint NOT NULL,
	"invoice_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "pass_through_item_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "pass_through_item_amount_ck" CHECK ("pass_through_item"."amount_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "vat_rate" (
	"country" text NOT NULL,
	"kind" text NOT NULL,
	"valid_from" date NOT NULL,
	"rate_pct" numeric(5, 2) NOT NULL,
	CONSTRAINT "vat_rate_pk" PRIMARY KEY("country","kind","valid_from"),
	CONSTRAINT "vat_rate_kind_ck" CHECK ("vat_rate"."kind" in ('standard','reduced'))
);
--> statement-breakpoint
ALTER TABLE "invoice" DROP CONSTRAINT "invoice_kind_ck";--> statement-breakpoint
ALTER TABLE "invoice" DROP CONSTRAINT "invoice_cancel_ck";--> statement-breakpoint
ALTER TABLE "invoice_line" DROP CONSTRAINT "invoice_line_kind_ck";--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "dunning_number_pattern" text DEFAULT 'MA-{JJJJ}-{NNNN}' NOT NULL;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "vat_mode" text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE "dunning" ADD COLUMN "number" text;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "service_from" date;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "vat_manual" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "vat_adjustment_cents" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "gross_adjustment_cents" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "pass_through_cents" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "is_manual" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "external_number" text;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "dunning_days" integer;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "collection_since" date;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "collection_note" text;--> statement-breakpoint
ALTER TABLE "invoice_line" ADD COLUMN "pass_through_item_id" uuid;--> statement-breakpoint
ALTER TABLE "payment" ADD COLUMN "receipt_no" text;--> statement-breakpoint
ALTER TABLE "payment" ADD COLUMN "internal_note" text;--> statement-breakpoint
ALTER TABLE "payment" ADD COLUMN "print_note" text;--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD COLUMN "carry_open_items" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_write_off" ADD CONSTRAINT "invoice_write_off_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_write_off" ADD CONSTRAINT "invoice_write_off_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."invoice"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pass_through_item" ADD CONSTRAINT "pass_through_item_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pass_through_item" ADD CONSTRAINT "pass_through_item_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pass_through_item" ADD CONSTRAINT "pass_through_item_addendum_fk" FOREIGN KEY ("tenant_id","addendum_id") REFERENCES "public"."fee_calculation"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pass_through_item" ADD CONSTRAINT "pass_through_item_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."invoice"("tenant_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_pass_through_fk" FOREIGN KEY ("tenant_id","pass_through_item_id") REFERENCES "public"."pass_through_item"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_vat_mode_ck" CHECK ("project"."vat_mode" in ('standard','reduced','zero','manual'));--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_dunning_days_ck" CHECK ("invoice"."dunning_days" is null or "invoice"."dunning_days" between 0 and 365);--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_kind_ck" CHECK ("invoice"."kind" in ('progress','partial','final','cancellation','partial_cancellation'));--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_cancel_ck" CHECK (("invoice"."kind" in ('cancellation','partial_cancellation')) = ("invoice"."cancels_invoice_id" is not null));--> statement-breakpoint
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_kind_ck" CHECK ("invoice_line"."kind" in ('fee','additional_cost','time_fee','deduction','gross_adjustment','pass_through'));