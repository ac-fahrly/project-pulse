CREATE TABLE "document" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_type" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"content" "bytea" NOT NULL,
	"locked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "document_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "document_owner_ck" CHECK ("document"."owner_type" in ('subcontract_order','incoming_invoice')),
	CONSTRAINT "document_size_ck" CHECK ("document"."size_bytes" between 1 and 10485760 and octet_length("document"."content") = "document"."size_bytes")
);
--> statement-breakpoint
CREATE TABLE "incoming_invoice" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"address_id" uuid NOT NULL,
	"document_no" text NOT NULL,
	"kind" text DEFAULT 'progress' NOT NULL,
	"invoice_date" date NOT NULL,
	"received_on" date NOT NULL,
	"due_date" date,
	"net_cents" bigint DEFAULT 0 NOT NULL,
	"vat_rate_pct" numeric(5, 2) DEFAULT '19' NOT NULL,
	"vat_cents" bigint DEFAULT 0 NOT NULL,
	"gross_cents" bigint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'received' NOT NULL,
	"entered_by" uuid,
	"checked_by" uuid,
	"checked_at" timestamp with time zone,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"return_comment" text,
	"paid_on" date,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "incoming_invoice_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "incoming_invoice_document_uq" UNIQUE("tenant_id","address_id","document_no"),
	CONSTRAINT "incoming_invoice_status_ck" CHECK ("incoming_invoice"."status" in ('received','checked','approved')),
	CONSTRAINT "incoming_invoice_kind_ck" CHECK ("incoming_invoice"."kind" in ('progress','final')),
	CONSTRAINT "incoming_invoice_vat_ck" CHECK ("incoming_invoice"."vat_rate_pct" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "incoming_invoice_line" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"position_id" uuid NOT NULL,
	"net_cents" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "incoming_invoice_line_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "incoming_invoice_line_position_uq" UNIQUE("tenant_id","invoice_id","position_id")
);
--> statement-breakpoint
CREATE TABLE "subcontract_order" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"address_id" uuid NOT NULL,
	"contact_id" uuid,
	"number" text,
	"title" text NOT NULL,
	"status" text DEFAULT 'offer' NOT NULL,
	"offer_date" date,
	"ordered_on" date,
	"completed_on" date,
	"cancelled_on" date,
	"vat_rate_pct" numeric(5, 2) DEFAULT '19' NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "subcontract_order_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "subcontract_order_status_ck" CHECK ("subcontract_order"."status" in ('offer','ordered','completed','cancelled')),
	CONSTRAINT "subcontract_order_vat_ck" CHECK ("subcontract_order"."vat_rate_pct" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "subcontract_order_status" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"status" text NOT NULL,
	"date" date NOT NULL,
	"changed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "subcontract_order_status_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "subcontract_order_status_ck" CHECK ("subcontract_order_status"."status" in ('offer','ordered','completed','cancelled'))
);
--> statement-breakpoint
CREATE TABLE "subcontract_position" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"phase_id" uuid NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"description" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "subcontract_position_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "subcontract_position_amount_ck" CHECK ("subcontract_position"."amount_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "tenant_options" DROP CONSTRAINT "tenant_options_billing_ck";--> statement-breakpoint
ALTER TABLE "posting" DROP CONSTRAINT "posting_source_ck";--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "incoming_approval_limit_cents" bigint DEFAULT 5000000 NOT NULL;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incoming_invoice" ADD CONSTRAINT "incoming_invoice_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incoming_invoice" ADD CONSTRAINT "incoming_invoice_entered_by_user_account_id_fk" FOREIGN KEY ("entered_by") REFERENCES "public"."user_account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incoming_invoice" ADD CONSTRAINT "incoming_invoice_checked_by_user_account_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."user_account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incoming_invoice" ADD CONSTRAINT "incoming_invoice_approved_by_user_account_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user_account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incoming_invoice" ADD CONSTRAINT "incoming_invoice_order_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."subcontract_order"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incoming_invoice" ADD CONSTRAINT "incoming_invoice_address_fk" FOREIGN KEY ("tenant_id","address_id") REFERENCES "public"."address"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incoming_invoice_line" ADD CONSTRAINT "incoming_invoice_line_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incoming_invoice_line" ADD CONSTRAINT "incoming_invoice_line_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."incoming_invoice"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incoming_invoice_line" ADD CONSTRAINT "incoming_invoice_line_position_fk" FOREIGN KEY ("tenant_id","position_id") REFERENCES "public"."subcontract_position"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_order" ADD CONSTRAINT "subcontract_order_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_order" ADD CONSTRAINT "subcontract_order_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_order" ADD CONSTRAINT "subcontract_order_address_fk" FOREIGN KEY ("tenant_id","address_id") REFERENCES "public"."address"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_order" ADD CONSTRAINT "subcontract_order_contact_fk" FOREIGN KEY ("tenant_id","contact_id") REFERENCES "public"."address_contact"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_order_status" ADD CONSTRAINT "subcontract_order_status_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_order_status" ADD CONSTRAINT "subcontract_order_status_changed_by_user_account_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."user_account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_order_status" ADD CONSTRAINT "subcontract_order_status_order_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."subcontract_order"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_position" ADD CONSTRAINT "subcontract_position_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_position" ADD CONSTRAINT "subcontract_position_order_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."subcontract_order"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_position" ADD CONSTRAINT "subcontract_position_phase_fk" FOREIGN KEY ("tenant_id","phase_id") REFERENCES "public"."phase"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_owner_idx" ON "document" USING btree ("tenant_id","owner_type","owner_id");--> statement-breakpoint
CREATE INDEX "incoming_invoice_order_idx" ON "incoming_invoice" USING btree ("tenant_id","order_id");--> statement-breakpoint
CREATE INDEX "subcontract_order_project_idx" ON "subcontract_order" USING btree ("tenant_id","project_id");--> statement-breakpoint
CREATE INDEX "subcontract_position_order_idx" ON "subcontract_position" USING btree ("tenant_id","order_id");--> statement-breakpoint
ALTER TABLE "tenant_options" ADD CONSTRAINT "tenant_options_billing_ck" CHECK ("tenant_options"."invoice_approval_limit_cents" >= 0 and "tenant_options"."incoming_approval_limit_cents" >= 0 and "tenant_options"."warn_billable_cents" >= 0 and "tenant_options"."warn_billable_days" between 1 and 366
          and "tenant_options"."vat_taxation" in ('accrual','cash') and "tenant_options"."vat_period" in ('month','quarter') and "tenant_options"."vat_special_prepayment_cents" >= 0);--> statement-breakpoint
ALTER TABLE "posting" ADD CONSTRAINT "posting_source_ck" CHECK ("posting"."source_type" in ('cost_booking','salary','invoice','incoming_invoice'));