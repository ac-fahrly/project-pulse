CREATE TABLE "vacation_settlement" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"entitlement_days" numeric(6, 2) NOT NULL,
	"carried_in_days" numeric(6, 2) NOT NULL,
	"expired_carry_days" numeric(6, 2) NOT NULL,
	"taken_days" numeric(6, 2) NOT NULL,
	"special_days" numeric(6, 2) NOT NULL,
	"remaining_days" numeric(6, 2) NOT NULL,
	"carried_out_days" numeric(6, 2) NOT NULL,
	"expired_days" numeric(6, 2) NOT NULL,
	"paid_days" numeric(6, 2) NOT NULL,
	"carried_expires_on" date,
	"note" text,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "vacation_settlement_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "vacation_settlement_uq" UNIQUE("tenant_id","employee_id","year"),
	CONSTRAINT "vacation_settlement_split_ck" CHECK ("vacation_settlement"."carried_out_days" + "vacation_settlement"."expired_days" + "vacation_settlement"."paid_days" = "vacation_settlement"."remaining_days"),
	CONSTRAINT "vacation_settlement_nonneg_ck" CHECK ("vacation_settlement"."expired_days" >= 0 and "vacation_settlement"."paid_days" >= 0)
);
--> statement-breakpoint
ALTER TABLE "fiscal_year" ADD COLUMN "locked_by" uuid;--> statement-breakpoint
ALTER TABLE "fiscal_year" ADD COLUMN "lock_reason" text;--> statement-breakpoint
ALTER TABLE "fiscal_year" ADD COLUMN "unlocked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "fiscal_year" ADD COLUMN "unlocked_by" uuid;--> statement-breakpoint
ALTER TABLE "fiscal_year" ADD COLUMN "unlock_reason" text;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "vacation_carry_expiry" text DEFAULT '03-31';--> statement-breakpoint
ALTER TABLE "vacation_settlement" ADD CONSTRAINT "vacation_settlement_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vacation_settlement" ADD CONSTRAINT "vacation_settlement_closed_by_user_account_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."user_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vacation_settlement" ADD CONSTRAINT "vacation_settlement_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE cascade ON UPDATE no action;