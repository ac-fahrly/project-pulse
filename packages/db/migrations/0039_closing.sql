CREATE TABLE "overtime_adjustment" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"kind" text NOT NULL,
	"minutes" integer NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "overtime_adjustment_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "overtime_adjustment_kind_ck" CHECK ("overtime_adjustment"."kind" in ('opening','payout','correction')),
	CONSTRAINT "overtime_adjustment_minutes_ck" CHECK ("overtime_adjustment"."minutes" <> 0 and abs("overtime_adjustment"."minutes") <= 600000),
	CONSTRAINT "overtime_adjustment_reason_ck" CHECK (length(trim("overtime_adjustment"."reason")) > 0)
);
--> statement-breakpoint
CREATE TABLE "overtime_month" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"month" date NOT NULL,
	"soll_minutes" integer NOT NULL,
	"ist_minutes" integer NOT NULL,
	"raw_minutes" integer NOT NULL,
	"inclusive_minutes" integer NOT NULL,
	"credited_minutes" integer NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "overtime_month_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "overtime_month_uq" UNIQUE("tenant_id","employee_id","month"),
	CONSTRAINT "overtime_month_first_ck" CHECK (extract(day from "overtime_month"."month") = 1)
);
--> statement-breakpoint
ALTER TABLE "overtime_adjustment" ADD CONSTRAINT "overtime_adjustment_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "overtime_adjustment" ADD CONSTRAINT "overtime_adjustment_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "overtime_month" ADD CONSTRAINT "overtime_month_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "overtime_month" ADD CONSTRAINT "overtime_month_closed_by_user_account_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."user_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "overtime_month" ADD CONSTRAINT "overtime_month_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE cascade ON UPDATE no action;