CREATE TABLE "bank_balance" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"date" date NOT NULL,
	"balance_cents" bigint NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "bank_balance_day_uq" UNIQUE("tenant_id","bank_account_id","date"),
	CONSTRAINT "bank_balance_source_ck" CHECK ("bank_balance"."source" in ('manual','camt'))
);
--> statement-breakpoint
CREATE TABLE "base_interest_rate" (
	"valid_from" date PRIMARY KEY NOT NULL,
	"rate_pct" numeric(6, 3) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dunning" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"level" integer NOT NULL,
	"date" date NOT NULL,
	"open_cents" bigint NOT NULL,
	"fee_cents" bigint DEFAULT 0 NOT NULL,
	"interest_cents" bigint DEFAULT 0 NOT NULL,
	"flat_fee_cents" bigint DEFAULT 0 NOT NULL,
	"interest_basis" jsonb,
	"sent_via" text DEFAULT 'print' NOT NULL,
	"locked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "dunning_level_uq" UNIQUE("tenant_id","invoice_id","level"),
	CONSTRAINT "dunning_level_range_ck" CHECK ("dunning"."level" between 1 and 4),
	CONSTRAINT "dunning_sent_ck" CHECK ("dunning"."sent_via" in ('print','mail'))
);
--> statement-breakpoint
CREATE TABLE "dunning_block" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid,
	"address_id" uuid,
	"reason" text NOT NULL,
	"until" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "dunning_block_target_ck" CHECK (("dunning_block"."invoice_id" is null) <> ("dunning_block"."address_id" is null))
);
--> statement-breakpoint
CREATE TABLE "dunning_level" (
	"tenant_id" uuid NOT NULL,
	"level" integer NOT NULL,
	"days_after_previous" integer NOT NULL,
	"fee_cents" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "dunning_level_pk" PRIMARY KEY("tenant_id","level"),
	CONSTRAINT "dunning_level_ck" CHECK ("dunning_level"."level" between 1 and 4 and "dunning_level"."days_after_previous" between 0 and 365 and "dunning_level"."fee_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "invoice" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"client_address_id" uuid,
	"kind" text NOT NULL,
	"cancels_invoice_id" uuid,
	"number" text,
	"invoice_date" date NOT NULL,
	"due_date" date,
	"service_until" date,
	"vat_rate_pct" numeric(5, 2) DEFAULT '19' NOT NULL,
	"net_cents" bigint DEFAULT 0 NOT NULL,
	"vat_cents" bigint DEFAULT 0 NOT NULL,
	"gross_cents" bigint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"submitted_at" timestamp with time zone,
	"submitted_by" uuid,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	"return_comment" text,
	"locked_at" timestamp with time zone,
	"is_intercompany" boolean DEFAULT false NOT NULL,
	"format" text DEFAULT 'pdf' NOT NULL,
	"intro" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "invoice_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "invoice_number_uq" UNIQUE("tenant_id","number"),
	CONSTRAINT "invoice_kind_ck" CHECK ("invoice"."kind" in ('progress','partial','final','cancellation')),
	CONSTRAINT "invoice_status_ck" CHECK ("invoice"."status" in ('draft','in_approval','released','cancelled')),
	CONSTRAINT "invoice_cancel_ck" CHECK (("invoice"."kind" = 'cancellation') = ("invoice"."cancels_invoice_id" is not null)),
	CONSTRAINT "invoice_number_ck" CHECK (("invoice"."status" in ('released','cancelled')) = ("invoice"."number" is not null)),
	CONSTRAINT "invoice_format_ck" CHECK ("invoice"."format" in ('pdf','xrechnung','zugferd')),
	CONSTRAINT "invoice_vat_ck" CHECK ("invoice"."vat_rate_pct" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "invoice_line" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"phase_id" uuid,
	"sort" integer DEFAULT 0 NOT NULL,
	"kind" text DEFAULT 'fee' NOT NULL,
	"description" text NOT NULL,
	"cumulative_cents" bigint,
	"previous_cents" bigint,
	"net_cents" bigint NOT NULL,
	CONSTRAINT "invoice_line_kind_ck" CHECK ("invoice_line"."kind" in ('fee','additional_cost','time_fee','deduction'))
);
--> statement-breakpoint
CREATE TABLE "invoice_number_sequence" (
	"tenant_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"next_value" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "invoice_number_sequence_pk" PRIMARY KEY("tenant_id","year"),
	CONSTRAINT "invoice_number_sequence_ck" CHECK ("invoice_number_sequence"."next_value" >= 1)
);
--> statement-breakpoint
CREATE TABLE "payment" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"bank_account_id" uuid,
	"date" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	"payer_address_id" uuid,
	"reference" text,
	"source" text DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "payment_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "payment_source_ck" CHECK ("payment"."source" in ('manual','camt')),
	CONSTRAINT "payment_amount_ck" CHECK ("payment"."amount_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "payment_allocation" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"amount_cents" bigint NOT NULL,
	"difference_cents" bigint DEFAULT 0 NOT NULL,
	"difference_reason" text,
	CONSTRAINT "payment_allocation_reason_ck" CHECK ("payment_allocation"."difference_reason" is null or "payment_allocation"."difference_reason" in ('skonto','retention','partial','other')),
	CONSTRAINT "payment_allocation_diff_ck" CHECK ("payment_allocation"."difference_cents" = 0 or "payment_allocation"."difference_reason" is not null)
);
--> statement-breakpoint
ALTER TABLE "project_warning" DROP CONSTRAINT "project_warning_kind_ck";--> statement-breakpoint
ALTER TABLE "posting" DROP CONSTRAINT "posting_source_ck";--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "invoice_prefix" text DEFAULT 'RE-' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "invoice_approval_limit_cents" bigint DEFAULT 5000000 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "warn_billable_cents" bigint DEFAULT 1000000 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "warn_billable_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "vat_taxation" text DEFAULT 'accrual' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "vat_period" text DEFAULT 'month' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "vat_extension" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "vat_special_prepayment_cents" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_balance" ADD CONSTRAINT "bank_balance_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_balance" ADD CONSTRAINT "bank_balance_account_fk" FOREIGN KEY ("tenant_id","bank_account_id") REFERENCES "public"."bank_account"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning" ADD CONSTRAINT "dunning_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning" ADD CONSTRAINT "dunning_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."invoice"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_block" ADD CONSTRAINT "dunning_block_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_block" ADD CONSTRAINT "dunning_block_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."invoice"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_block" ADD CONSTRAINT "dunning_block_address_fk" FOREIGN KEY ("tenant_id","address_id") REFERENCES "public"."address"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_level" ADD CONSTRAINT "dunning_level_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_submitted_by_user_account_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."user_account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_approved_by_user_account_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user_account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."project"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_client_fk" FOREIGN KEY ("tenant_id","client_address_id") REFERENCES "public"."address"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_cancels_fk" FOREIGN KEY ("tenant_id","cancels_invoice_id") REFERENCES "public"."invoice"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."invoice"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_phase_fk" FOREIGN KEY ("tenant_id","phase_id") REFERENCES "public"."phase"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_number_sequence" ADD CONSTRAINT "invoice_number_sequence_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_bank_fk" FOREIGN KEY ("tenant_id","bank_account_id") REFERENCES "public"."bank_account"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_payer_fk" FOREIGN KEY ("tenant_id","payer_address_id") REFERENCES "public"."address"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocation" ADD CONSTRAINT "payment_allocation_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocation" ADD CONSTRAINT "payment_allocation_payment_fk" FOREIGN KEY ("tenant_id","payment_id") REFERENCES "public"."payment"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocation" ADD CONSTRAINT "payment_allocation_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."invoice"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_project_idx" ON "invoice" USING btree ("tenant_id","project_id");--> statement-breakpoint
CREATE INDEX "invoice_line_invoice_idx" ON "invoice_line" USING btree ("tenant_id","invoice_id");--> statement-breakpoint
CREATE INDEX "payment_date_idx" ON "payment" USING btree ("tenant_id","date");--> statement-breakpoint
CREATE INDEX "payment_allocation_invoice_idx" ON "payment_allocation" USING btree ("tenant_id","invoice_id");--> statement-breakpoint
ALTER TABLE "tenant_options" ADD CONSTRAINT "tenant_options_billing_ck" CHECK ("tenant_options"."invoice_approval_limit_cents" >= 0 and "tenant_options"."warn_billable_cents" >= 0 and "tenant_options"."warn_billable_days" between 1 and 366
          and "tenant_options"."vat_taxation" in ('accrual','cash') and "tenant_options"."vat_period" in ('month','quarter') and "tenant_options"."vat_special_prepayment_cents" >= 0);--> statement-breakpoint
ALTER TABLE "project_warning" ADD CONSTRAINT "project_warning_kind_ck" CHECK ("project_warning"."kind" in ('hours_reserve_negative','budget_consumed','hours_without_budget','progress_stale','forecast_missing','billable_not_invoiced','invoice_overdue'));--> statement-breakpoint
ALTER TABLE "posting" ADD CONSTRAINT "posting_source_ck" CHECK ("posting"."source_type" in ('cost_booking','salary','invoice'));