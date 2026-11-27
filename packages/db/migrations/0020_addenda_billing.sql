ALTER TABLE "tenant_options" DROP CONSTRAINT "tenant_options_billing_ck";--> statement-breakpoint
ALTER TABLE "org_unit" ADD COLUMN "short_code" text;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "invoice_number_pattern" text DEFAULT 'RE-{JJJJ}-{NNNN}' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "invoice_number_per_unit" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "payment_term_days" integer DEFAULT 14 NOT NULL;--> statement-breakpoint
ALTER TABLE "order_intake" ADD COLUMN "addendum_id" uuid;--> statement-breakpoint
ALTER TABLE "phase" ADD COLUMN "addendum_id" uuid;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "retention_mode" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "retention_flat_cents" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "addendum_id" uuid;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "recipient" jsonb;--> statement-breakpoint
ALTER TABLE "invoice_number_sequence" ADD COLUMN "scope" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD COLUMN "retention_mode" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD COLUMN "retention_flat_cents" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD COLUMN "kind" text DEFAULT 'main' NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD COLUMN "addendum_no" integer;--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD COLUMN "number" text;--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD COLUMN "status" text;--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD COLUMN "offered_on" date;--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD COLUMN "accepted_on" date;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_addendum_fk" FOREIGN KEY ("tenant_id","addendum_id") REFERENCES "public"."fee_calculation"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_number_sequence" DROP CONSTRAINT "invoice_number_sequence_pk";
--> statement-breakpoint
ALTER TABLE "invoice_number_sequence" ADD CONSTRAINT "invoice_number_sequence_pk" PRIMARY KEY("tenant_id","year","scope");--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD CONSTRAINT "fee_calculation_addendum_no_uq" UNIQUE("tenant_id","project_id","addendum_no");--> statement-breakpoint
ALTER TABLE "tenant_options" ADD CONSTRAINT "tenant_options_billing_ck" CHECK ("tenant_options"."invoice_approval_limit_cents" >= 0 and "tenant_options"."incoming_approval_limit_cents" >= 0 and "tenant_options"."payment_term_days" between 0 and 365 and "tenant_options"."warn_billable_cents" >= 0 and "tenant_options"."warn_billable_days" between 1 and 366
          and "tenant_options"."vat_taxation" in ('accrual','cash') and "tenant_options"."vat_period" in ('month','quarter') and "tenant_options"."vat_special_prepayment_cents" >= 0);--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_retention_mode_ck" CHECK ("invoice"."retention_mode" in ('none','cumulative','invoice','flat'));--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD CONSTRAINT "fee_calculation_kind_ck" CHECK ("fee_calculation"."kind" in ('main','addendum'));--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD CONSTRAINT "fee_calculation_addendum_ck" CHECK (("fee_calculation"."kind" = 'addendum') = ("fee_calculation"."addendum_no" is not null and "fee_calculation"."number" is not null and "fee_calculation"."status" is not null));--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD CONSTRAINT "fee_calculation_status_ck" CHECK ("fee_calculation"."status" is null or "fee_calculation"."status" in ('draft','sent','commissioned','rejected','withdrawn'));--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD CONSTRAINT "fee_calculation_reason_ck" CHECK ("fee_calculation"."reason" is null or "fee_calculation"."reason" in ('planning_change','extension','time_extension','special_service','other'));--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD CONSTRAINT "fee_calculation_retention_ck" CHECK ("fee_calculation"."retention_mode" in ('none','cumulative','invoice','flat') and "fee_calculation"."retention_flat_cents" >= 0);